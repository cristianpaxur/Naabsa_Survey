import { availableParallelism } from 'node:os';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    // Cada arquivo de fidelidade descompacta e renderiza vários Word de 12 MB.
    // Evita disputar CPU com mais de quatro renderizações sem afrouxar prazos.
    minWorkers: 1,
    maxWorkers: Math.min(4, availableParallelism()),
    include: ['src/**/*.test.ts'],
  },
});
