export class MellowError extends Error {
  constructor(
    message: string,
    public code: "not_found" | "invalid" | "conflict" | "forbidden" = "invalid",
  ) {
    super(message);
    this.name = "MellowError";
  }
}

export function assertEnum<T extends string>(field: string, value: unknown, allowed: readonly T[]): T {
  if (typeof value !== "string" || !(allowed as readonly string[]).includes(value)) {
    throw new MellowError(`Invalid ${field} ${JSON.stringify(value)}. Allowed: ${allowed.join(", ")}`);
  }
  return value as T;
}

export function assertKnownFields(obj: Record<string, unknown>, allowed: readonly string[], what = "field"): void {
  for (const k of Object.keys(obj)) {
    if (!allowed.includes(k)) throw new MellowError(`Unknown ${what} "${k}". Allowed: ${allowed.join(", ")}`);
  }
}

export function notFound(what: string, id: string | number): MellowError {
  return new MellowError(`${what} ${id} not found`, "not_found");
}
