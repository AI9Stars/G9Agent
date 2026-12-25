import assert from "node:assert/strict";
import test from "node:test";

import { G9AGENT_GATEWAY_PROTOCOL_VERSION } from "../../src/gateway/protocol/version.js";
import { G9AGENT_GATEWAY_PROTOCOL_VERSION_WEB } from "../../src/web/client/protocol.js";
import { connectBrowserGateway } from "./browser-connection.js";

test("browser and canonical gateway clients use the same protocol version", () => {
  assert.equal(G9AGENT_GATEWAY_PROTOCOL_VERSION_WEB, G9AGENT_GATEWAY_PROTOCOL_VERSION);
});

test("browser steering and cancellation round-trip the active run and queue item", async (t) => {
  const target = { sessionKey: "web:session", runId: "run", itemId: "item" };
  const input = { ...target, message: "Use the updated report" };
  const { client, requests, hello } = await connectBrowserGateway(t, {
    async steerTurn(received) {
      assert.deepEqual(received, input);
      return { accepted: true };
    },
    async cancelSteer(received) {
      assert.deepEqual(received, target);
      return { cancelled: false, reason: "too_late" };
    },
  });
  assert.equal(hello.protocolVersion, G9AGENT_GATEWAY_PROTOCOL_VERSION);
  assert.deepEqual(await client.steerTurn(input), { accepted: true });
  assert.deepEqual(await client.cancelSteer(target), { cancelled: false, reason: "too_late" });
  assert.deepEqual(requests.map(request => request.method), ["steer_turn", "cancel_steer"]);
});
