// Runtime mode and simulation isolation guards. Pure functions so they can be unit-tested cleanly.

export type AppEnv = "production" | "staging" | "development";

export function getAppEnv(env: Record<string, string | undefined> = process.env): AppEnv {
  const raw = env.APP_ENV?.trim().toLowerCase();
  if (raw === "production" || raw === "prod") return "production";
  if (raw === "staging" || raw === "stage" || raw === "test") return "staging";
  if (raw === "development" || raw === "dev" || raw === "local") return "development";
  return env.NODE_ENV?.trim().toLowerCase() === "production" ? "production" : "development";
}

export function isSimulationMode(env: Record<string, string | undefined> = process.env): boolean {
  return env.SIMULATION_MODE?.trim().toLowerCase() === "true";
}

// Ensures simulation/test overrides can never silently run alongside real-money production traffic.
export function assertSafeRuntimeMode(env: Record<string, string | undefined> = process.env): {
  appEnv: AppEnv;
  simulationMode: boolean;
} {
  const appEnv = getAppEnv(env);
  const simulationMode = isSimulationMode(env);

  if (appEnv === "production") {
    if (simulationMode) {
      throw new Error("SIMULATION_MODE=true cannot be enabled when APP_ENV=production (set APP_ENV=staging for simulation)");
    }
    if (env.DISABLE_RATE_LIMITS?.trim().toLowerCase() === "true") {
      throw new Error("DISABLE_RATE_LIMITS=true cannot be enabled in production");
    }
    if (env.REQUIRE_EMAIL_VERIFICATION?.trim().toLowerCase() === "false") {
      throw new Error("REQUIRE_EMAIL_VERIFICATION=false cannot be used in production");
    }
  }

  return { appEnv, simulationMode };
}
