declare module "nb360-worker" {
  const worker: { fetch(req: Request, env: unknown, ctx: unknown): Promise<Response> };
  export default worker;
}
