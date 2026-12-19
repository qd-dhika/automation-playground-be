import { openapi, Operation } from './openapi';

// Logging in stores the tokens, so the other requests work without copying them by hand
const SAVE_TOKEN = [
  'if (pm.response.code === 200) {',
  '  const { data } = pm.response.json();',
  "  pm.collectionVariables.set('token', data.accessToken);",
  "  if (data.refreshToken) pm.collectionVariables.set('refreshToken', data.refreshToken);",
  '}',
];
const TOKEN_PATHS = ['/api/auth/login', '/api/auth/refresh'];

function toRequest(method: string, path: string, operation: Operation) {
  const segments = path.slice(1).split('/').map((s) => s.replace(/^\{(\w+)\}$/, ':$1'));
  const parameters = operation.parameters ?? [];
  const query = parameters.filter((p) => p.in === 'query').map((p) => ({ key: p.name, value: '', disabled: true }));
  const variable = parameters.filter((p) => p.in === 'path').map((p) => ({ key: p.name, value: '' }));
  const content = operation.requestBody?.content;
  const json = content?.['application/json'];
  const body = json
    ? { mode: 'raw', raw: JSON.stringify(json.example ?? {}, null, 2), options: { raw: { language: 'json' } } }
    : content && { mode: 'file', file: {} };

  return {
    name: operation.summary,
    ...(TOKEN_PATHS.includes(path)
      ? { event: [{ listen: 'test', script: { type: 'text/javascript', exec: SAVE_TOKEN } }] }
      : {}),
    request: {
      method: method.toUpperCase(),
      ...(operation.security ? {} : { auth: { type: 'noauth' } }),
      header: json ? [{ key: 'Content-Type', value: 'application/json' }] : [],
      url: {
        raw: `{{baseUrl}}/${segments.join('/')}`,
        host: ['{{baseUrl}}'],
        path: segments,
        ...(query.length ? { query } : {}),
        ...(variable.length ? { variable } : {}),
      },
      ...(body ? { body } : {}),
    },
  };
}

export function postmanCollection(baseUrl: string) {
  const folders = new Map<string, object[]>();
  for (const [path, operations] of Object.entries(openapi.paths)) {
    for (const [method, operation] of Object.entries(operations)) {
      const [tag] = operation.tags;
      folders.set(tag, [...(folders.get(tag) ?? []), toRequest(method, path, operation)]);
    }
  }
  return {
    info: {
      name: openapi.info.title,
      description: openapi.info.description,
      schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
    },
    auth: { type: 'bearer', bearer: [{ key: 'token', value: '{{token}}', type: 'string' }] },
    variable: [
      { key: 'baseUrl', value: baseUrl.replace(/\/$/, '') },
      { key: 'token', value: '' },
      { key: 'refreshToken', value: '' },
    ],
    item: [...folders].map(([name, item]) => ({ name, item })),
  };
}
