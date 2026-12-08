# 本地模型计量

Ollama 和 MLX-LM 分别以 `ollama` 和 `mlx` 出现在用量页。两项都需要显式开启。计量记录只包含模型名、时间、入口和 Token 数。本地推理的价格标为零。

## Ollama

Ollama 照常监听 `127.0.0.1:11434`。开启后，AiTool 的 `serve` 进程在 `127.0.0.1:11435` 提供独立监听。把需要计量的客户端指向 `http://127.0.0.1:11435`，OpenAI 兼容客户端使用 `http://127.0.0.1:11435/v1`。

```sh
aitool ollama-proxy enable
aitool ollama-proxy status
aitool ollama-proxy disable
```

端口可用 `enable --port 12435 --upstream http://127.0.0.1:12434` 调整。`aitool ollama-proxy run` 可在前台运行独立监听。代理使用本机地址，按 Ollama 的响应统计原生 JSON、NDJSON 或兼容 SSE 公布的用量。Ollama Cloud 请求使用[独立的云端额度入口](ollama-cloud-quota.md)。

## MLX-LM

在具备 MLX-LM 的 Python 环境中查找 `site-packages`，选择对应目录安装。重新启动该 Python 进程后，钩子会按生成器或服务的响应统计用量。

```sh
python -c 'import sysconfig; print(sysconfig.get_path("purelib"))'
aitool mlx-hook install /absolute/path/to/site-packages
aitool mlx-hook status
aitool mlx-hook remove /absolute/path/to/site-packages
```

钩子使用 Python 环境的 `.pth` 加载，移除后在下一次启动时失效。Linux 测试使用合成 Python 包验证安装、生成计数和移除，Apple Silicon 上的真实 MLX-LM 推理待实机验证。

## 同步

两项使用 `~/.tokentracker/tracker/` 下各自的用量日志。可从仪表盘发起本地同步，或分别运行以下命令。

```sh
aitool sync --auto --from-notify --source ollama
aitool sync --auto --from-notify --source mlx
```

关闭监听或移除钩子后，已入账记录仍可在用量页查询。
