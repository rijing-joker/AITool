# Fixed go-keyring target. No credential value appears in command arguments.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class AiToolAgyCredential {
  [StructLayout(LayoutKind.Sequential)]
  struct Credential {
    public UInt32 Flags, Type;
    public IntPtr TargetName, Comment;
    public UInt32 LastWrittenLow, LastWrittenHigh, BlobSize;
    public IntPtr Blob;
    public UInt32 Persist, AttributeCount;
    public IntPtr Attributes, TargetAlias, UserName;
  }
  [DllImport("advapi32.dll", EntryPoint="CredReadW", CharSet=CharSet.Unicode, SetLastError=true)]
  static extern bool ReadNative(string target, UInt32 type, UInt32 flags, out IntPtr credential);
  [DllImport("advapi32.dll", EntryPoint="CredWriteW", CharSet=CharSet.Unicode, SetLastError=true)]
  static extern bool WriteNative(ref Credential credential, UInt32 flags);
  [DllImport("advapi32.dll")] static extern void CredFree(IntPtr credential);
  const string Target = "gemini:antigravity";
  public static string Read() {
    IntPtr p;
    if (!ReadNative(Target, 1, 0, out p)) {
      if (Marshal.GetLastWin32Error() == 1168) return null;
      throw new InvalidOperationException("Credential read failed");
    }
    try {
      var c = (Credential)Marshal.PtrToStructure(p, typeof(Credential));
      if (c.Type != 1 || c.BlobSize > 2560 || (c.BlobSize > 0 && c.Blob == IntPtr.Zero)) throw new InvalidOperationException("Credential format invalid");
      if (c.BlobSize == 0) return null;
      byte[] bytes = new byte[c.BlobSize]; Marshal.Copy(c.Blob, bytes, 0, bytes.Length);
      return new UTF8Encoding(false, true).GetString(bytes);
    } finally { CredFree(p); }
  }
  public static void Write(string value) {
    byte[] bytes = new UTF8Encoding(false, true).GetBytes(value);
    if (bytes.Length == 0 || bytes.Length > 2560) throw new InvalidOperationException("Credential size invalid");
    IntPtr target = IntPtr.Zero, user = IntPtr.Zero, blob = IntPtr.Zero;
    try {
      target = Marshal.StringToCoTaskMemUni(Target); user = Marshal.StringToCoTaskMemUni("antigravity");
      blob = Marshal.AllocCoTaskMem(bytes.Length); Marshal.Copy(bytes, 0, blob, bytes.Length);
      var c = new Credential { Type = 1, TargetName = target, UserName = user, Blob = blob, BlobSize = (UInt32)bytes.Length, Persist = 2 };
      if (!WriteNative(ref c, 0)) throw new InvalidOperationException("Credential write failed");
    } finally {
      Array.Clear(bytes, 0, bytes.Length);
      if (blob != IntPtr.Zero) { for (int i = 0; i < bytes.Length; i++) Marshal.WriteByte(blob, i, 0); Marshal.FreeCoTaskMem(blob); }
      if (target != IntPtr.Zero) Marshal.FreeCoTaskMem(target);
      if (user != IntPtr.Zero) Marshal.FreeCoTaskMem(user);
    }
  }
}
'@
$credentialMutex = $null
$mutexHeld = $false
try {
  $inputValue = [Console]::In.ReadToEnd()
  if ($inputValue.Length -gt 16384) { throw 'Input limit' }
  $request = $inputValue | ConvertFrom-Json
  if ($request.operation -eq 'protect' -and $request.directory -is [string]) {
    $full = [IO.Path]::GetFullPath($request.directory)
    $base = [IO.Path]::GetFullPath((Join-Path ([Environment]::GetFolderPath('UserProfile')) '.aitool\provider-switch'))
    if (-not ([String]::Equals($full, $base, [StringComparison]::OrdinalIgnoreCase) -or $full.StartsWith($base + '\', [StringComparison]::OrdinalIgnoreCase))) { throw 'Private directory scope' }
    $directory = Get-Item -LiteralPath $full -Force
    if (-not $directory.PSIsContainer -or ($directory.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Private directory redirected' }
    $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
    $acl = New-Object Security.AccessControl.DirectorySecurity
    $acl.SetOwner($sid)
    $acl.SetAccessRuleProtection($true, $false)
    $rule = New-Object Security.AccessControl.FileSystemAccessRule($sid, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow')
    $acl.AddAccessRule($rule)
    Set-Acl -LiteralPath $full -AclObject $acl
    @{ ok = $true } | ConvertTo-Json -Compress
  } elseif ($request.operation -eq 'read') {
    @{ ok = $true; value = [AiToolAgyCredential]::Read() } | ConvertTo-Json -Compress
  } elseif ($request.operation -eq 'write' -and $request.value -is [string]) {
    # This mutex serializes AiTool bridge writers. Native-client participation
    # remains a Windows acceptance gate; fingerprints detect outside changes.
    $credentialMutex = New-Object System.Threading.Mutex($false, 'Local\AiTool.Agy.Credential.gemini.antigravity')
    try { $mutexHeld = $credentialMutex.WaitOne(5000) } catch [System.Threading.AbandonedMutexException] { $mutexHeld = $true }
    if (-not $mutexHeld) { throw 'AGY_WINDOWS_BUSY' }
    if ($request.PSObject.Properties.Name -contains 'expected') {
      $live = [AiToolAgyCredential]::Read()
      if (-not [String]::Equals($live, $request.expected, [StringComparison]::Ordinal)) { throw 'AGY_WINDOWS_CONFLICT' }
    }
    [AiToolAgyCredential]::Write($request.value)
    if (-not [String]::Equals([AiToolAgyCredential]::Read(), $request.value, [StringComparison]::Ordinal)) { throw 'AGY_WINDOWS_WRITE_UNCERTAIN' }
    @{ ok = $true } | ConvertTo-Json -Compress
  } else { throw 'Unknown operation' }
} catch {
  $failureCode = 'AGY_WINDOWS_NATIVE_FAILED'
  if ($_.Exception.Message -in @('AGY_WINDOWS_BUSY', 'AGY_WINDOWS_CONFLICT', 'AGY_WINDOWS_WRITE_UNCERTAIN')) { $failureCode = $_.Exception.Message }
  @{ ok = $false; error = $failureCode } | ConvertTo-Json -Compress
  exit 1
} finally {
  if ($mutexHeld) { $credentialMutex.ReleaseMutex() }
  if ($credentialMutex) { $credentialMutex.Dispose() }
}
