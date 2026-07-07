import { startRuntimeConfigController } from './startup';

let handle: Awaited<ReturnType<typeof startRuntimeConfigController>> | null = null;

async function main(): Promise<void> {
  handle = await startRuntimeConfigController();
}

async function stop(signal: string): Promise<void> {
  try {
    await handle?.stop();
  } finally {
    console.log(JSON.stringify({ event: 'runtime_config_controller_stopped', signal }));
    process.exit(0);
  }
}

process.once('SIGTERM', () => {
  void stop('SIGTERM');
});

process.once('SIGINT', () => {
  void stop('SIGINT');
});

main().catch((error) => {
  const message = error instanceof Error ? error.stack || error.message : String(error);
  console.error(
    JSON.stringify({ event: 'runtime_config_controller_start_failed', error: message }),
  );
  process.exit(1);
});
