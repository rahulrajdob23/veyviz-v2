import { NestFactory } from '@nestjs/core';
import { TopologyModule } from './modules/topology.module';
import {
  DayOneTopologyBootstrapService,
  readDayOneTopologySeedFromEnv,
} from './services/day-one-topology-bootstrap';

async function main() {
  const app = await NestFactory.createApplicationContext(TopologyModule, {
    logger: ['log', 'warn', 'error'],
  });
  try {
    const bootstrap = app.get(DayOneTopologyBootstrapService);
    const seed = readDayOneTopologySeedFromEnv();
    const result = await bootstrap.applySeed(seed);
    console.log(
      JSON.stringify({
        event: 'day_one_topology_bootstrap_complete',
        ...result,
      }),
    );
  } finally {
    await app.close();
  }
}

main().catch((error) => {
  console.error('[day-one-topology-bootstrap] failed', error);
  process.exit(1);
});
