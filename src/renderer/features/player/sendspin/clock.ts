/**
 * Master clock for the Sendspin source role. The server is the protocol's
 * clock master: the same monotonic microsecond clock must stamp both
 * `server/time` replies and the timestamps of outgoing binary audio chunks,
 * otherwise players cannot converge their Kalman filter offset.
 */
export function masterClockUs(): number {
    return Math.floor(performance.now() * 1000);
}
