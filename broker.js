/**
 * Broker demo connector interface.
 *
 * STATUS: No officially documented public Quotex trading API was verified for this build,
 * so the shipped connector is `UnavailableBroker` (fail-closed). The interface below is what an
 * officially supported, verified demo integration must implement. Do NOT implement it with
 * undocumented endpoints, DOM clicking, cookie/session extraction or protection bypasses.
 *
 *   available: boolean
 *   verifyAccountMode(): Promise<{ verified: boolean, mode: 'demo'|'live'|'unknown', reason?: string }>
 *       Must use authoritative integration data (never a URL, screenshot, label or assumption).
 *   submitOrder(order): Promise<{ acknowledged: boolean, orderId?: string, rejected?: boolean, reason?: string }>
 *       `acknowledged: true` with an orderId means the broker accepted the order.
 */
export const UnavailableBroker = {
  name: 'none',
  available: false,
  async verifyAccountMode() {
    return { verified: false, mode: 'unknown', reason: 'no_verified_demo_integration' };
  },
  async submitOrder() {
    throw new Error('no broker integration is available');
  },
};

export function createBroker(config) {
  // Only "none" exists today. Add verified, officially supported connectors here.
  if (config.execution.brokerDemoConnector !== 'none') {
    // Unknown connector names fail closed to the unavailable broker.
    return { ...UnavailableBroker, requested: config.execution.brokerDemoConnector };
  }
  return UnavailableBroker;
}
