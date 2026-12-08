/*
 * Compositions are JavaScript, and `new Function` is no sandbox: any function's constructor
 * reaches the real global scope. So the compiler worker is started from an iframe with
 * `sandbox="allow-scripts"`, which gives it a unique opaque origin: no cookies, no storage
 * or caches of this app, no access to the page. Its Content Security Policy, which a blob
 * worker inherits, permits no network requests and no script except the compiler itself.
 * The page talks to each worker over its own MessagePort and treats replies as untrusted
 * data (src/score/check.ts).
 */
const policy = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval' blob:",
  "worker-src blob:",
].join("; ");

// The host only starts and stops workers; composition code never runs in the frame itself.
const host = `
let url;
const workers = new Map();
onmessage = ({ source, data, ports }) => {
  if (source !== parent) return;
  if (data.script !== undefined)
    url = URL.createObjectURL(new Blob([data.script], { type: "text/javascript" }));
  else if (data.start !== undefined) {
    try {
      const worker = new Worker(url);
      worker.onerror = (event) => {
        event.preventDefault();
        parent.postMessage({ failed: data.start, message: event.message || "" }, "*");
      };
      worker.postMessage({ port: ports[0] }, [ports[0]]);
      workers.set(data.start, worker);
    } catch (error) {
      parent.postMessage({ failed: data.start, message: String(error) }, "*");
    }
  } else if (data.stop !== undefined) {
    workers.get(data.stop)?.terminate();
    workers.delete(data.stop);
  }
};
parent.postMessage({ ready: true }, "*");
`;

let frame: HTMLIFrameElement | undefined,
  ready = false;
const queue: [unknown, Transferable[]][] = [];
const failures = new Map<number, (message: string) => void>();
let ids = 0;

function send(message: unknown, transfer: Transferable[] = []) {
  if (!frame) {
    frame = document.createElement("iframe");
    frame.sandbox.add("allow-scripts");
    frame.hidden = true;
    frame.title = "Composition sandbox";
    frame.srcdoc = `<!doctype html><meta http-equiv="Content-Security-Policy" content="${policy}"><script>${host}</script>`;
    // A separate chunk, fetched while the frame loads.
    const script = import("virtual:compiler-script").then((m) => m.default);
    let started = false;
    addEventListener("message", async ({ source, data }) => {
      if (!frame || source !== frame.contentWindow) return;
      if (data?.ready && !started) {
        started = true;
        frame.contentWindow!.postMessage({ script: await script }, "*");
        ready = true;
        for (const [queued, ports] of queue.splice(0))
          frame.contentWindow!.postMessage(queued, "*", ports);
      } else if (typeof data?.failed === "number")
        failures.get(data.failed)?.(String(data.message ?? "").slice(0, 300));
    });
    document.body.append(frame);
  }
  if (ready) frame.contentWindow!.postMessage(message, "*", transfer);
  else queue.push([message, transfer]);
}

/** A compiler worker inside the sandbox, with the subset of the Worker interface the page uses. */
export class SandboxedCompiler {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: { message: string }) => void) | null = null;
  private readonly id = ++ids;
  private readonly port: MessagePort;

  constructor() {
    const channel = new MessageChannel();
    this.port = channel.port1;
    this.port.onmessage = ({ data }) => this.onmessage?.({ data });
    failures.set(this.id, (message) => this.onerror?.({ message }));
    send({ start: this.id }, [channel.port2]);
  }

  postMessage(data: unknown) {
    this.port.postMessage(data);
  }

  terminate() {
    send({ stop: this.id });
    this.port.close();
    failures.delete(this.id);
  }
}
