/** What a house has around Sowel, reduced to listening: InfluxDB and an MQTT broker. */
import { createServer as createHttp } from "node:http";
import { createServer as createTcp, type AddressInfo, type Server, type Socket } from "node:net";
import { gunzipSync } from "node:zlib";
import mqttPacket from "mqtt-packet";

const listen = async (server: Server): Promise<number> => {
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return (server.address() as AddressInfo).port;
};

export interface FakeInflux {
  port: number;
  /** The line protocol received since the last call. */
  take(): string[];
  close(): void;
}

/** Keeps what is written. It answers no query: curves need a real InfluxDB (`npm run test:e2e`). */
export async function fakeInflux(): Promise<FakeInflux> {
  let lines: string[] = [];
  const server = createHttp((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      if (!request.url?.startsWith("/api/v2/write")) return response.writeHead(404).end();
      const body = Buffer.concat(chunks);
      const text = (
        request.headers["content-encoding"] === "gzip" ? gunzipSync(body) : body
      ).toString("utf8");
      lines.push(...text.split("\n").filter(Boolean));
      return response.writeHead(204).end();
    });
  });
  const port = await listen(server);
  return {
    port,
    take: () => {
      const taken = lines;
      lines = [];
      return taken;
    },
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

export interface FakeBroker {
  port: number;
  /** `topic payload`, received since the last call. */
  take(): string[];
  close(): void;
}

export async function fakeBroker(): Promise<FakeBroker> {
  let messages: string[] = [];
  const sockets = new Set<Socket>();
  const server = createTcp((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => socket.destroy());
    const answer = (packet: mqttPacket.Packet) => socket.write(mqttPacket.generate(packet));
    const parser = mqttPacket.parser();
    parser.on("packet", (packet: mqttPacket.Packet) => {
      if (packet.cmd === "connect") {
        answer({ cmd: "connack", returnCode: 0, sessionPresent: false });
      } else if (packet.cmd === "pingreq") {
        answer({ cmd: "pingresp" });
      } else if (packet.cmd === "publish") {
        messages.push(`${packet.topic} ${packet.payload.toString()}`);
        if (packet.qos === 1) answer({ cmd: "puback", messageId: packet.messageId });
      }
    });
    socket.on("data", (data) => parser.parse(Buffer.from(data)));
  });
  const port = await listen(server);
  return {
    port,
    take: () => {
      const taken = messages;
      messages = [];
      return taken;
    },
    close: () => {
      for (const socket of sockets) socket.destroy();
      server.close();
    },
  };
}
