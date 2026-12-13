import request from 'supertest';
import { createTestApp } from './helpers/app';
import { apiRouters } from '../src/app';

const app = createTestApp();

type Layer = { route?: { path: string; methods: Record<string, boolean> }; handle?: { stack?: Layer[] } };

const stackOf = (router: unknown) => (router as { stack: Layer[] }).stack;
const operations = (prefix: string, stack: Layer[]) =>
  stack.flatMap(({ route }) => {
    if (!route) return [];
    const path = (prefix + route.path).replace(/(.)\/$/, '$1').replace(/:(\w+)/g, '{$1}');
    return Object.keys(route.methods).map((method) => `${method} ${path}`);
  });

// Served by middleware rather than a route, so they are not in the router stacks
const middlewareRoutes = ['get /api/docs/', 'get /api/uploads/{file}'];

function mountedOperations() {
  const appStack = stackOf((app as unknown as { router: unknown }).router);
  // A router mounted in app.ts without being listed in apiRouters would be missed
  expect(appStack.filter((l) => l.handle?.stack).length).toBe(apiRouters.length);
  return [
    ...operations('', appStack),
    ...apiRouters.flatMap(([prefix, router]) => operations(prefix, stackOf(router))),
    ...middlewareRoutes,
  ].sort();
}

const specOperations = (paths: Record<string, object>) =>
  Object.entries(paths).flatMap(([path, item]) => Object.keys(item).map((method) => `${method} ${path}`)).sort();

describe('API docs', () => {
  it('openapi.json lists exactly the mounted routes', async () => {
    const res = await request(app).get('/api/openapi.json');
    expect(res.status).toBe(200);
    expect(res.body.openapi).toMatch(/^3\.0\./);
    expect(specOperations(res.body.paths)).toEqual(mountedOperations());
  });

  it('declares every path parameter and a response for every operation', async () => {
    const { body } = await request(app).get('/api/openapi.json');
    for (const [path, item] of Object.entries<Record<string, any>>(body.paths)) {
      for (const operation of Object.values(item)) {
        const declared = (operation.parameters ?? []).filter((p: any) => p.in === 'path').map((p: any) => p.name);
        expect(declared).toEqual([...path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]));
        expect(Object.keys(operation.responses).length).toBeGreaterThan(0);
      }
    }
  });

  it('serves Swagger UI', async () => {
    const page = await request(app).get('/api/docs/');
    expect(page.status).toBe(200);
    expect(page.text).toContain('swagger-ui');
    expect((await request(app).get('/api/docs/swagger-ui-init.js')).text).toContain('/api/orders/{id}/invoice');
    expect((await request(app).get('/api/docs/swagger-ui-bundle.js')).status).toBe(200);
  });

  it('offers a Postman v2.1 collection with every operation', async () => {
    const res = await request(app).get('/api/postman.json');
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toMatch(/^attachment; filename=".+\.json"$/);
    expect(res.body.info.schema).toBe('https://schema.getpostman.com/json/collection/v2.1.0/collection.json');
    const requests = res.body.item.flatMap((folder: any) => folder.item);
    const { body } = await request(app).get('/api/openapi.json');
    expect(requests.length).toBe(specOperations(body.paths).length);
    const login = requests.find((r: any) => r.request.url.raw === '{{baseUrl}}/api/auth/login');
    expect(JSON.parse(login.request.body.raw)).toHaveProperty('email');
    expect(login.event[0].script.exec.join('\n')).toContain('token');
    expect(res.body.variable.map((v: any) => v.key)).toEqual(expect.arrayContaining(['baseUrl', 'token']));
  });
});
