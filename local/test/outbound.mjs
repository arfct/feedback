// Records every connection this process opens. Loaded before a relay with --import, it writes
// them to REVISION_TEST_OUTBOUND.
import { appendFileSync } from "node:fs";
import net from "node:net";

export const opened = [];
const { connect } = net.Socket.prototype;
net.Socket.prototype.connect = function (...args) {
  const [options] = Array.isArray(args[0]) ? args[0] : args;
  const to = `${options?.host ?? "localhost"}:${options?.port ?? options?.path ?? options}`;
  opened.push(to);
  if (process.env.REVISION_TEST_OUTBOUND) appendFileSync(process.env.REVISION_TEST_OUTBOUND, `${to}\n`);
  return connect.apply(this, args);
};
