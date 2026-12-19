// OpenAPI 3.0 description of every route. tests/docs.test.ts fails when a mounted route is missing here.
type Schema = Record<string, unknown>;
type Method = 'get' | 'post' | 'put' | 'delete';
type Parameter = { name: string; in: 'path' | 'query'; required?: boolean; description?: string; schema: Schema };

export interface Operation {
  tags: string[];
  summary: string;
  description?: string;
  security?: Record<string, string[]>[];
  parameters?: Parameter[];
  requestBody?: { required: boolean; content: Record<string, { schema: Schema; example?: unknown }> };
  responses: Record<string, { description: string; content?: Record<string, { schema: Schema }> }>;
}

interface Options {
  auth?: 'user' | 'admin';
  query?: Record<string, Schema>;
  body?: Record<string, Schema>;
  required?: string[];
  example?: unknown;
  image?: boolean;
  success?: 200 | 201;
  produces?: string;
  errors?: number[];
  description?: string;
}

const text = { type: 'string' };
const integer = { type: 'integer' };
const number = { type: 'number' };
const boolean = { type: 'boolean' };
const binary = { type: 'string', format: 'binary' };
const oneOf = (...values: string[]) => ({ type: 'string', enum: values });
const orderStatus = oneOf('pending', 'processing', 'shipped', 'delivered', 'cancelled');

const RESPONSE_TEXT: Record<number, string> = {
  200: 'OK',
  201: 'Created',
  400: 'Invalid request',
  401: 'Missing or wrong credentials',
  403: 'Not allowed for this account',
  404: 'Not found',
  409: 'Already in use',
  413: 'File is too large',
  429: 'Too many requests',
};

const paths: Record<string, Partial<Record<Method, Operation>>> = {};

function add(method: Method, path: string, tag: string, summary: string, options: Options = {}) {
  const parameters: Parameter[] = [
    ...[...path.matchAll(/\{(\w+)\}/g)].map(([, name]) => ({ name, in: 'path' as const, required: true, schema: text })),
    // "description" belongs to the parameter, the rest to its schema
    ...Object.entries(options.query ?? {}).map(([name, { description, ...schema }]) => ({
      name,
      in: 'query' as const,
      description: description as string | undefined,
      schema,
    })),
  ];

  const success = options.success ?? 200;
  const responses: Operation['responses'] = {
    [success]: {
      description: RESPONSE_TEXT[success],
      content: { [options.produces ?? 'application/json']: { schema: options.produces ? binary : { type: 'object' } } },
    },
  };
  const errors = [...(options.errors ?? []), ...(options.auth ? [401] : []), ...(options.auth === 'admin' ? [403] : [])];
  // Every /api route is rate limited
  for (const code of [...errors, 429]) responses[code] = { description: RESPONSE_TEXT[code] };

  let requestBody: Operation['requestBody'];
  if (options.body) {
    const schema = { type: 'object', properties: options.body, ...(options.required ? { required: options.required } : {}) };
    requestBody = { required: true, content: { 'application/json': { schema, example: options.example } } };
  } else if (options.image) {
    const types = ['image/png', 'image/jpeg', 'image/webp'];
    requestBody = { required: true, content: Object.fromEntries(types.map((type) => [type, { schema: binary }])) };
  }

  (paths[path] ??= {})[method] = {
    tags: [tag],
    summary,
    ...(options.description ? { description: options.description } : {}),
    ...(options.auth ? { security: [{ bearerAuth: [] }] } : {}),
    ...(parameters.length ? { parameters } : {}),
    ...(requestBody ? { requestBody } : {}),
    responses,
  };
}

const paging = { page: integer, limit: integer };
const password = { type: 'string', minLength: 8 };
const quantity = { type: 'integer', minimum: 1 };
const readOnly = 'The demo admin gets 403 "Read-only for the demo admin".';
const builtInOnly = 'The demo admin gets 403 for a built-in product (isBuiltIn true).';
const masked = 'For the demo admin every email is masked (r***@example.com).';
const perMinute = (limit: number) => `Limit: ${limit} requests a minute per client.`;
const productBody = { name: text, description: text, price: number, stock: integer, categoryId: text, imageUrl: text };

add('get', '/api/health', 'System', 'Health check');
add('get', '/api/version', 'System', 'Version and commit of the running build');
add('post', '/api/test/reset', 'System', 'Put all data back to the starting state', {
  description: 'Only when the server runs with ENABLE_TEST_API=true (CI and local runs); the public site answers 404. No login needed.',
  errors: [404],
});
add('get', '/api/openapi.json', 'System', 'This description of the API');
add('get', '/api/docs/', 'System', 'Swagger UI', { produces: 'text/html' });
add('get', '/api/postman.json', 'System', 'Download the Postman collection');
add('get', '/api/uploads/{file}', 'System', 'An uploaded image', { produces: 'image/*', errors: [404] });

add('post', '/api/auth/register', 'Auth', 'Create an account', {
  body: { name: text, email: text, password },
  required: ['name', 'email', 'password'],
  example: { name: 'QA Tester', email: 'qa@example.com', password: 'Password123!' },
  success: 201,
  errors: [400, 409],
  description: perMinute(20),
});
add('post', '/api/auth/login', 'Auth', 'Log in and get the tokens', {
  body: { email: text, password: text },
  required: ['email', 'password'],
  example: { email: 'qa@example.com', password: 'Password123!' },
  errors: [400, 401],
  description: `The user object has isDemo: true for a shared demo account. ${perMinute(60)}`,
});
add('post', '/api/auth/refresh', 'Auth', 'Get a new access token', {
  body: { refreshToken: text },
  required: ['refreshToken'],
  example: { refreshToken: '{{refreshToken}}' },
  errors: [400, 401],
});
add('post', '/api/auth/logout', 'Auth', 'Revoke a refresh token', {
  auth: 'user',
  body: { refreshToken: text },
  errors: [400],
  example: { refreshToken: '{{refreshToken}}' },
});

add('get', '/api/categories', 'Products', 'List categories');
add('get', '/api/products', 'Products', 'List products', {
  description: 'isBuiltIn is true for the products the shop starts with. ratingAverage is null and reviewCount 0 without reviews; sort=rating puts the best average first, unrated last.',
  query: {
    ...paging,
    search: { ...text, description: 'Part of the name' },
    categoryId: { ...text, description: 'One category id, or several separated by commas' },
    minPrice: { ...number, description: 'Ignored when not a number >= 0' },
    maxPrice: { ...number, description: 'Ignored when not a number >= 0' },
    inStock: { ...boolean, description: 'true hides sold out products' },
    minRating: { ...integer, description: 'Only products with an average rating of at least this (1-5); ignored otherwise' },
    sort: oneOf('newest', 'price_asc', 'price_desc', 'name_asc', 'name_desc', 'rating'),
  },
});
add('get', '/api/products/{id}', 'Products', 'Product detail', { errors: [404] });

const reviewBody = {
  rating: { type: 'integer', minimum: 1, maximum: 5 },
  title: { type: 'string', maxLength: 80 },
  body: { type: 'string', minLength: 1, maxLength: 1000 },
};
const reviewExample = { rating: 4, title: 'Solid', body: 'Works as described.' };
add('get', '/api/products/{id}/reviews', 'Reviews', 'List the reviews of a product', {
  description: 'Public; a valid token only adds mine: true on your own review. author is a first name and last initial. '
    + 'meta carries average (1 decimal, null without reviews), count and distribution per star.',
  query: {
    ...paging,
    sort: oneOf('newest', 'highest', 'lowest'),
  },
  errors: [404],
});
add('post', '/api/products/{id}/reviews', 'Reviews', 'Review a product', {
  auth: 'user',
  description: 'One review per user and product (409 "You already reviewed this product"). The demo accounts may review too.',
  body: reviewBody,
  required: ['rating', 'body'],
  example: reviewExample,
  success: 201,
  errors: [400, 404, 409],
});
add('put', '/api/reviews/{id}', 'Reviews', 'Change your review', {
  auth: 'user',
  description: 'Only the author; anyone else gets 403.',
  body: reviewBody,
  required: ['rating', 'body'],
  example: reviewExample,
  errors: [400, 403, 404],
});
add('delete', '/api/reviews/{id}', 'Reviews', 'Delete a review', {
  auth: 'user',
  description: 'The author or an admin. The demo admin can only delete its own reviews.',
  errors: [403, 404],
});

add('get', '/api/cart', 'Cart', 'List your cart', { auth: 'user' });
add('post', '/api/cart', 'Cart', 'Add a product to the cart', {
  auth: 'user',
  body: { productId: text, quantity },
  required: ['productId', 'quantity'],
  example: { productId: '', quantity: 1 },
  success: 201,
  errors: [400, 404],
});
add('put', '/api/cart/{id}', 'Cart', 'Change a quantity', {
  auth: 'user',
  body: { quantity },
  required: ['quantity'],
  example: { quantity: 2 },
  errors: [400, 404],
});
add('delete', '/api/cart/{id}', 'Cart', 'Remove a cart item', { auth: 'user', errors: [404] });

add('post', '/api/orders', 'Orders', 'Place an order from the cart', {
  auth: 'user',
  body: {
    shippingAddress: { type: 'string', minLength: 5 },
    shippingMethod: { ...oneOf('regular', 'express', 'same_day'), default: 'regular', description: 'Fee 0, 5.00 or 12.00' },
    deliveryDate: { type: 'string', format: 'date', nullable: true, description: 'From today to today + 30 days (Asia/Jakarta); same_day accepts only today. null means none' },
    paymentMethod: { ...oneOf('card', 'bank_transfer', 'cod'), default: 'cod' },
    couponCode: { type: 'string', nullable: true, description: 'Optional, not case sensitive. Checked again when the order is placed (same errors as POST /api/coupons/validate). The order stores couponCode and discount' },
  },
  required: ['shippingAddress'],
  example: { shippingAddress: 'Jl. Contoh No. 1, Jakarta', shippingMethod: 'express', paymentMethod: 'cod' },
  success: 201,
  errors: [400],
});
add('get', '/api/orders', 'Orders', 'List your orders', {
  auth: 'user',
  query: { ...paging, status: orderStatus, sort: oneOf('date_desc', 'date_asc', 'total_desc', 'total_asc') },
  errors: [400],
});
add('get', '/api/orders/{id}', 'Orders', 'Order detail', { auth: 'user', errors: [404] });
add('get', '/api/orders/{id}/invoice', 'Orders', 'Download the invoice as PDF', {
  auth: 'user',
  produces: 'application/pdf',
  errors: [404],
});

add('post', '/api/coupons/validate', 'Coupons', 'Check a coupon code for a subtotal', {
  auth: 'user',
  description: 'Does not use the coupon. Seeded codes: WELCOME10 (10% off), SAVE5 ($5 off, min $30), BIG20 (20% off, min $100), '
    + 'ONCE50 (50% off, one use only), EXPIRED15 (expired), OFFLINE25 (not active). The discount applies to the items subtotal only, '
    + 'percent is rounded to cents and a fixed amount never exceeds the subtotal. 400 errors: "Coupon not found", "Coupon is not active", '
    + '"Coupon has expired", "Coupon has been used up", "Minimum order is $<n>"',
  body: {
    code: { type: 'string', description: 'Not case sensitive' },
    subtotal: { type: 'number', minimum: 0, description: 'Items subtotal in dollars' },
  },
  required: ['code', 'subtotal'],
  example: { code: 'WELCOME10', subtotal: 120 },
  errors: [400],
});

add('get', '/api/profile', 'Profile', 'Your profile', {
  auth: 'user',
  description: 'isDemo is true for a shared demo account.',
});
add('put', '/api/profile', 'Profile', 'Update name or email', {
  auth: 'user',
  body: { name: text, email: text },
  example: { name: 'QA Tester' },
  errors: [400, 403, 409],
  description: 'A demo account gets 403 when the email is changed.',
});
add('put', '/api/profile/password', 'Profile', 'Change your password', {
  auth: 'user',
  body: { currentPassword: text, newPassword: password },
  required: ['currentPassword', 'newPassword'],
  example: { currentPassword: 'Password123!', newPassword: 'NewPassword123!' },
  errors: [400, 403],
  description: 'A demo account gets 403.',
});
add('post', '/api/profile/avatar', 'Profile', 'Upload a profile picture (PNG, JPG or WebP, max 2 MB)', {
  auth: 'user',
  image: true,
  errors: [400, 413],
  description: perMinute(20),
});

add('get', '/api/admin/stats', 'Admin', 'Dashboard numbers', { auth: 'admin' });
add('post', '/api/admin/uploads', 'Admin', 'Upload a product image (PNG, JPG or WebP, max 2 MB)', {
  auth: 'admin',
  image: true,
  success: 201,
  errors: [400, 413],
  description: `${readOnly} ${perMinute(20)}`,
});
add('get', '/api/admin/products', 'Admin', 'List all products', {
  auth: 'admin',
  query: { ...paging, search: text, categoryId: text },
});
add('post', '/api/admin/products', 'Admin', 'Create a product', {
  auth: 'admin',
  body: productBody,
  required: ['name', 'description', 'price', 'stock', 'categoryId'],
  example: { name: 'New product', description: 'Description', price: 9.99, stock: 10, categoryId: '' },
  success: 201,
  errors: [400],
});
add('put', '/api/admin/products/{id}', 'Admin', 'Update a product', {
  auth: 'admin',
  body: { ...productBody, isActive: boolean },
  description: builtInOnly,
  example: { stock: 10 },
  errors: [400, 404],
});
add('delete', '/api/admin/products/{id}', 'Admin', 'Delete a product', {
  auth: 'admin',
  errors: [404],
  description: builtInOnly,
});
add('get', '/api/admin/users', 'Admin', 'List users', {
  auth: 'admin',
  query: { ...paging, search: { ...text, description: 'Part of the name or email; names only for the demo admin' } },
  description: masked,
});
add('put', '/api/admin/users/{id}', 'Admin', 'Change a user', {
  auth: 'admin',
  body: { isActive: boolean, role: oneOf('user', 'admin') },
  description: readOnly,
  example: { isActive: true },
  errors: [400, 404],
});
add('delete', '/api/admin/users/{id}', 'Admin', 'Delete a user', { auth: 'admin', errors: [404], description: readOnly });
add('get', '/api/admin/orders', 'Admin', 'List all orders', {
  auth: 'admin',
  query: { ...paging, status: orderStatus },
  errors: [400],
  description: masked,
});
add('put', '/api/admin/orders/{id}', 'Admin', 'Change an order status', {
  auth: 'admin',
  body: { status: orderStatus },
  required: ['status'],
  example: { status: 'processing' },
  errors: [400, 404],
});
add('post', '/api/admin/reset', 'Admin', 'Reset all demo data (main admin only)', {
  auth: 'admin',
  description:
    'Removes orders, carts, uploads, extra products and every account except main admins and the demo accounts, '
    + `and restores the starting data. Also runs every night at 03:00 Asia/Jakarta. ${readOnly}`,
});

export const openapi = {
  openapi: '3.0.3',
  info: {
    title: 'ShopPlayground API',
    version: '1.0.0',
    description:
      'Practice API for automation testing. Log in, then use the accessToken with the Authorize button.\n\n'
      + 'Shared demo accounts: user@example.com / User123! and demo-admin@example.com / Demo123!.\n\n'
      + 'More than 600 requests a minute from one client gets 429. An invalid request body gets 400.\n\n'
      + 'Simulation: add ?delay=<ms> (0-5000) to wait before the answer and/or ?fail=<status> (400-599) or ?fail=random (about half of requests fail with 500, 502, 503 or 504) to get the error { "error": "Simulated <status> error" }. '
      + 'The headers X-Simulate-Delay and X-Simulate-Fail do the same; the query wins. Simulated responses carry X-Simulated: true. Health, version, test reset, docs and uploads are never simulated.',
  },
  servers: [{ url: '/' }],
  components: { securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } } },
  paths,
};
