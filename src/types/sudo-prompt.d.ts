// Type declarations for sudo-prompt
declare module "sudo-prompt" {
  interface SudoOptions {
    name?: string;
    icns?: string;
    env?: Record<string, string>;
  }

  function exec(
    command: string,
    options: SudoOptions,
    callback: (error: Error | null, stdout?: string | Buffer, stderr?: string | Buffer) => void
  ): void;

  export { exec };
}
