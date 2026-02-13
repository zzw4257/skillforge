import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const defaultData = () => ({
  skills: [],
  orders: [],
  executions: [],
  ratings: [],
  events: [],
  idempotency: [],
});

export function createStore(filePath) {
  const path = filePath;

  function ensure() {
    if (!existsSync(path)) {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, JSON.stringify(defaultData(), null, 2), 'utf-8');
    }
  }

  function read() {
    ensure();
    const raw = readFileSync(path, 'utf-8');
    const parsed = JSON.parse(raw || '{}');
    return {
      ...defaultData(),
      ...parsed,
    };
  }

  function write(data) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(data, null, 2), 'utf-8');
  }

  function mutate(fn) {
    const data = read();
    const result = fn(data);
    write(data);
    return result;
  }

  return {
    read,
    write,
    mutate,
  };
}
