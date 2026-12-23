/**
 * Serial async execution queue for ordered RTCDataChannel message handling.
 */

export function queue(): (task: () => void | Promise<void>) => void {
  let chain = Promise.resolve();
  return (task) => {
    chain = chain.then(task, task);
  };
}
