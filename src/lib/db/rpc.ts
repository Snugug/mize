/**
 * Minimal typed request/reply RPC protocol between the DB Web Worker and its client.
 */

type Reply<Value> = { id: number } & (
  | { ok: true; value: Value }
  | { ok: false; name: string; message: string }
);

export type Post<Method extends string, Args, Value> = (
  method: Method,
  args: Args,
) => Promise<Value>;

export function channel<Method extends string, Args, Value>(
  worker: Worker,
): Post<Method, Args, Value> {
  const pending = new Map<number, (reply: Reply<Value>) => void>();
  let counter = 0;

  worker.onmessage = ({ data }: MessageEvent<Reply<Value>>) => {
    pending.get(data.id)?.(data);
    pending.delete(data.id);
  };

  worker.onerror = (event: ErrorEvent) => {
    const message = event.message || 'The database worker failed to load';
    pending.forEach((settle, id) =>
      settle({ id, ok: false, name: 'WorkerError', message }),
    );
    pending.clear();
  };

  return (method, args) =>
    new Promise((resolve, reject) => {
      const id = ++counter;
      pending.set(id, (reply) => {
        if (reply.ok) resolve(reply.value);
        else reject(new Error(`${reply.name}: ${reply.message}`));
      });
      worker.postMessage({ id, method, args });
    });
}

export function serve<Method extends string, Args, Value>(
  run: (method: Method, args: Args) => Promise<Value>,
): void {
  self.onmessage = ({
    data,
  }: MessageEvent<{ id: number; method: Method; args: Args }>) => {
    const { id, method, args } = data;
    run(method, args).then(
      (value) => self.postMessage({ id, ok: true, value }),
      (err: unknown) => {
        const name = err instanceof Error ? err.name : 'Error';
        const message = err instanceof Error ? err.message : String(err);
        self.postMessage({ id, ok: false, name, message });
      },
    );
  };
}
