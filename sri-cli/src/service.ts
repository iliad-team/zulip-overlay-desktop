// How the tool reaches the overlay service: plain HTTP(S) with Node's own
// modules, through an HTTP proxy where the environment names one, or a unix
// socket for a service on the same machine.

import http from "node:http";
import https from "node:https";
import process from "node:process";
import tls from "node:tls";
import type {Duplex} from "node:stream";

export const defaultService = "https://mcp.iliad.ac/overlay";

// Something the one at the command line can act on: said without a stack.
export class Fail extends Error {
  hints: string[];

  constructor(message: string, hints: string | string[] = []) {
    super(message);
    this.hints = Array.isArray(hints) ? hints : [hints];
  }
}

export type Environ = Record<string, string | undefined>;
export type Answer = {
  status: number;
  body: unknown;
  text?: string;
  bytes?: Buffer;
};
// (method, path, body, token) -> the service's answer. A Buffer goes as a
// file's bytes, anything else as JSON.
export type Transport = (
  method: string,
  address: string,
  body: unknown,
  token: string | undefined,
) => Promise<Answer>;

function proxyFor(url: URL, environ: Environ): URL | undefined {
  const proxy =
    environ.HTTPS_PROXY ??
    environ.https_proxy ??
    environ.ALL_PROXY ??
    environ.all_proxy;
  if (!proxy) {
    return undefined;
  }

  const none = (environ.NO_PROXY ?? environ.no_proxy ?? "")
    .split(",")
    .map((one) => one.trim().toLowerCase())
    .filter(Boolean);
  const host = url.hostname.toLowerCase();
  if (
    none.some(
      (one) =>
        one === "*" ||
        host === one.replace(/^\./, "") ||
        host.endsWith(one.startsWith(".") ? one : `.${one}`),
    )
  ) {
    return undefined;
  }

  return URL.canParse(proxy) ? new URL(proxy) : undefined;
}

// A connection to `url`'s host through an HTTP proxy (CONNECT), which is how
// a sandboxed agent usually reaches anything.
async function tunnel(proxy: URL, url: URL): Promise<Duplex> {
  return new Promise((resolve, reject) => {
    const target = `${url.hostname}:${url.port || 443}`;
    const headers: Record<string, string> = {Host: target};
    if (proxy.username !== "") {
      headers["Proxy-Authorization"] = `Basic ${Buffer.from(
        `${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`,
      ).toString("base64")}`;
    }

    const lib = proxy.protocol === "https:" ? https : http;
    const asked = lib.request({
      host: proxy.hostname,
      port: proxy.port || (proxy.protocol === "https:" ? 443 : 80),
      method: "CONNECT",
      path: target,
      headers,
      timeout: 30_000,
    });
    asked.on("connect", (answer, socket) => {
      if (answer.statusCode === 200) {
        resolve(socket);
      } else {
        socket.destroy();
        reject(
          new Fail(
            `the proxy (${proxy.host}) refused the way to ${url.hostname}: ${answer.statusCode} ${answer.statusMessage ?? ""}`.trim(),
            "This environment may not be allowed to reach that host: ask whoever set it up to allow it.",
          ),
        );
      }
    });
    asked.on("timeout", () => {
      asked.destroy(new Error("the proxy did not answer"));
    });
    asked.on("error", reject);
    asked.end();
  });
}

// `service` is the service's address: https://…, http://… or
// unix:/path/to/socket.
export function transport(
  service: string,
  environ: Environ = process.env,
): Transport {
  return async (method, address, body, token) => {
    const file = Buffer.isBuffer(body);
    const payload =
      body === undefined ? undefined : file ? body : JSON.stringify(body);
    const headers: Record<string, string | number> = {
      Accept: "application/json",
      "User-Agent": "sri-cli",
      ...(payload !== undefined && {
        "Content-Type": file ? "application/octet-stream" : "application/json",
        "Content-Length": Buffer.byteLength(payload),
      }),
      ...(token && {Authorization: `Bearer ${token}`}),
    };
    let lib: typeof http | typeof https = http;
    let options: http.RequestOptions;
    if (service.startsWith("unix:")) {
      options = {socketPath: service.slice(5), path: address};
    } else {
      const url = new URL(service.replace(/\/+$/, "") + address);
      options = {
        host: url.hostname,
        port: url.port || (url.protocol === "https:" ? 443 : 80),
        path: url.pathname + url.search,
      };
      if (url.protocol === "https:") {
        lib = https;
        const proxy = proxyFor(url, environ);
        if (proxy) {
          const socket = await tunnel(proxy, url);
          // Node takes a connection of one's own only where no agent is
          // named at all; with `agent: false` it would connect directly.
          options.createConnection = () =>
            tls.connect({socket, servername: url.hostname});
        }
      }
    }

    return new Promise((resolve, reject) => {
      const asked = lib.request(
        {
          ...options,
          method,
          headers,
          // A file of tens of megabytes takes its time.
          timeout: file ? 600_000 : 120_000,
        },
        (answer) => {
          const parts: Buffer[] = [];
          answer.on("data", (part: Buffer) => parts.push(part));
          answer.on("end", () => {
            const bytes = Buffer.concat(parts);
            const text = bytes.toString("utf8");
            let read: unknown;
            try {
              read = JSON.parse(text);
            } catch {
              read = undefined;
            }

            resolve({status: answer.statusCode ?? 0, body: read, text, bytes});
          });
        },
      );
      asked.on("timeout", () => {
        asked.destroy(new Error("no answer in time"));
      });
      asked.on("error", reject);
      asked.end(payload);
    });
  };
}
