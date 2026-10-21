import { expect, type Request } from '@playwright/test';
import { e2eOrigin } from './e2e-servers';

// Account-erasure housekeeping is allowed, but must carry only its capability
// and owner identifier. Every other request body remains forbidden here.
export function expectOnlyErasureMetadata(requests: Request[]) {
  for (const request of requests) {
    const url = new URL(request.url()),
      path = url.pathname;

    expect(url.origin).toBe(e2eOrigin());
    expect(request.method()).toBe('POST');
    expect(['/api/account/device-erasure-key', '/api/account/deletion-result']).toContain(path);
    const body = request.postDataJSON();
    expect(Object.keys(body).sort()).toEqual(
      path.endsWith('/device-erasure-key') ? ['ownerId', 'receiptToken'] : ['receiptToken'],
    );
    expect(body.receiptToken).toMatch(/^[a-f0-9]{64}$/);
    if (path.endsWith('/device-erasure-key')) expect(body.ownerId).toMatch(/^[a-f0-9-]{36}$/);
  }
}
