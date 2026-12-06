// Where the pay routers are mounted in services/api/src/index.ts.
// If a panel shows "404 /something", change the matching prefix here and nowhere else.
export const PAY_API = {
  agent: "/agent", // agentRouter from services/api/src/pay/routes.ts
  ops: "/ops", // opsRouter from services/api/src/pay/routes.ts
} as const;
