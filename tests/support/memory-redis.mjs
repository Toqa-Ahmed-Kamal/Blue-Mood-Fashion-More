// In-memory stand-in for the Upstash REST pipeline (only the commands the platform code sends). Records every key.
export function installMemoryRedis() {
  const strings = new Map();
  const sets = new Map();
  const expiries = new Map();
  const touched = [];
  const alive = (key) => {
    const at = expiries.get(key);
    if (at !== undefined && at <= Date.now()) {
      strings.delete(key);
      sets.delete(key);
      expiries.delete(key);
    }
  };
  function run([name, ...args]) {
    const key = String(args[0] ?? "");
    touched.push(key);
    alive(key);
    switch (String(name).toUpperCase()) {
      case "GET": return strings.get(key) ?? null;
      case "SET": {
        const options = args.slice(2).map(String);
        if (options.includes("NX") && strings.has(key)) return null;
        strings.set(key, String(args[1]));
        const ex = options.indexOf("EX");
        if (ex >= 0) expiries.set(key, Date.now() + Number(options[ex + 1]) * 1000);
        else expiries.delete(key);
        return "OK";
      }
      case "DEL": {
        let removed = 0;
        for (const item of args.map(String)) removed += Number(strings.delete(item) || sets.delete(item));
        return removed;
      }
      case "SADD": {
        const set = sets.get(key) ?? new Set();
        sets.set(key, set);
        let added = 0;
        for (const member of args.slice(1).map(String)) {
          if (set.has(member)) continue;
          set.add(member);
          added += 1;
        }
        return added;
      }
      case "SMEMBERS": return [...(sets.get(key) ?? [])];
      case "EXPIRE": expiries.set(key, Date.now() + Number(args[1]) * 1000); return 1;
      case "INCR": { const value = Number(strings.get(key) ?? 0) + 1; strings.set(key, String(value)); return value; }
      default: throw new Error(`memory redis: unsupported ${name}`);
    }
  }
  process.env.KV_REST_API_URL = "https://memory.redis.test";
  process.env.KV_REST_API_TOKEN = "w";
  process.env.KV_REST_API_READ_ONLY_TOKEN = "r";
  globalThis.fetch = async (url, init) => {
    if (!String(url).endsWith("/pipeline")) throw new Error(`memory redis: unexpected fetch ${url}`);
    const commands = JSON.parse(init.body);
    return new Response(JSON.stringify(commands.map((command) => ({ result: run(command) }))), { status: 200 });
  };
  return { strings, sets, touched, clearTouched: () => touched.splice(0) };
}
