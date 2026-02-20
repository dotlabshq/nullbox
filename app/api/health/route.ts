import { NextResponse } from "next/server";
import { pingRedis } from "@/lib/redis";

export async function GET() {
  const redisOk = await pingRedis();

  const status = {
    status: redisOk ? "ok" : "degraded",
    redis: redisOk ? "ok" : "error",
    timestamp: new Date().toISOString(),
    version: process.env.npm_package_version ?? "0.1.0",
  };

  return NextResponse.json(status, {
    status: redisOk ? 200 : 503,
  });
}
