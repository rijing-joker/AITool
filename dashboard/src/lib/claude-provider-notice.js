import { copy } from "./copy";

export function withClaudeRestartNotice(message, result) {
  const transition = result?.claudeEnv || result?.applied?.claudeEnv;
  return transition?.restartKeys?.includes("ANTHROPIC_MODEL")
    ? `${message} ${copy("pswitch.claude.model_restart")}` : message;
}
