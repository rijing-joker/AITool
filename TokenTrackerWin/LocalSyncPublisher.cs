using System.Net.Http;
using System.Text;
using System.Text.Json;

namespace TokenTrackerWin;

/// <summary>
/// Performs the authenticated loopback exchange used by native background sync.
/// Keeping this protocol separate from the process lifecycle makes the request
/// ordering, flags, and cancellation behavior independently testable.
/// </summary>
internal sealed class LocalSyncPublisher
{
    private const string LocalAuthHeader = "x-tokentracker-local-auth";
    private const string BackgroundSyncBody =
        "{\"auto\":true,\"background\":true,\"allLocalSources\":true,\"publishAccount\":true,\"nativeOnlyWsl\":true}";

    private readonly HttpClient _httpClient;
    private readonly string _baseUrl;

    public LocalSyncPublisher(HttpClient httpClient, string baseUrl)
    {
        _httpClient = httpClient ?? throw new ArgumentNullException(nameof(httpClient));
        if (string.IsNullOrWhiteSpace(baseUrl))
            throw new ArgumentException("A loopback base URL is required.", nameof(baseUrl));
        _baseUrl = baseUrl.TrimEnd('/');
    }

    public async Task PublishAsync(CancellationToken cancellationToken = default)
    {
        using var authResponse = await _httpClient.GetAsync(
            _baseUrl + "/api/local-auth",
            HttpCompletionOption.ResponseHeadersRead,
            cancellationToken);
        authResponse.EnsureSuccessStatusCode();

        var authPayload = await authResponse.Content.ReadAsStringAsync(cancellationToken);
        var localAuthToken = ReadLocalAuthToken(authPayload);

        using var request = new HttpRequestMessage(
            HttpMethod.Post,
            _baseUrl + "/functions/tokentracker-local-sync");
        request.Headers.TryAddWithoutValidation(LocalAuthHeader, localAuthToken);
        request.Content = new StringContent(BackgroundSyncBody, Encoding.UTF8, "application/json");

        using var response = await _httpClient.SendAsync(
            request,
            HttpCompletionOption.ResponseHeadersRead,
            cancellationToken);
        response.EnsureSuccessStatusCode();
        var payload = await response.Content.ReadAsStringAsync(cancellationToken);
        if (response.StatusCode != System.Net.HttpStatusCode.Accepted) return;
        using var initial = JsonDocument.Parse(payload);
        if (initial.RootElement.TryGetProperty("running", out var running) && running.ValueKind == JsonValueKind.True &&
            initial.RootElement.TryGetProperty("taskId", out var taskId) && taskId.ValueKind == JsonValueKind.String)
        {
            var id = taskId.GetString()!;
            while (true)
            {
                await Task.Delay(TimeSpan.FromSeconds(2), cancellationToken);
                using var poll = new HttpRequestMessage(HttpMethod.Get,
                    _baseUrl + "/functions/tokentracker-local-sync-status?task=" + Uri.EscapeDataString(id));
                poll.Headers.TryAddWithoutValidation(LocalAuthHeader, localAuthToken);
                using var result = await _httpClient.SendAsync(poll, cancellationToken);
                result.EnsureSuccessStatusCode();
                using var state = JsonDocument.Parse(await result.Content.ReadAsStringAsync(cancellationToken));
                if (state.RootElement.TryGetProperty("ok", out var ok) && ok.ValueKind == JsonValueKind.False)
                    throw new HttpRequestException("Local sync did not complete.");
                if (!state.RootElement.TryGetProperty("running", out var active) || active.ValueKind != JsonValueKind.True) break;
            }
        }
    }

    private static string ReadLocalAuthToken(string payload)
    {
        try
        {
            using var document = JsonDocument.Parse(payload);
            if (document.RootElement.ValueKind == JsonValueKind.Object &&
                document.RootElement.TryGetProperty("token", out var tokenElement) &&
                tokenElement.ValueKind == JsonValueKind.String)
            {
                var token = tokenElement.GetString();
                if (!string.IsNullOrWhiteSpace(token)) return token;
            }
        }
        catch (JsonException)
        {
            // Convert malformed auth responses to the same safe protocol error
            // without echoing a response body that could contain credentials.
        }

        throw new InvalidOperationException("Local auth response did not include a token.");
    }
}
