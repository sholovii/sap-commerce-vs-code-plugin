import { describe, expect, it } from 'vitest';
import { computeLoadOrder, type OrderNode } from './loadOrder';

const platform = (name: string, ...requires: string[]): OrderNode => ({ name, requires, isPlatform: true });
const other = (name: string, ...requires: string[]): OrderNode => ({ name, requires, isPlatform: false });

describe('computeLoadOrder', () => {
  it("reproduces SAP Commerce 2211's order of the platform extensions", () => {
    // Dependencies and order as printed by the server ("Extensions in dependency order").
    const sapOrder = [
      platform('core'),
      platform('commons'),
      platform('deliveryzone'),
      platform('maintenanceweb'),
      platform('mediaweb'),
      platform('paymentstandard'),
      platform('scripting'),
      platform('processing', 'scripting', 'commons'),
      platform('impex', 'processing'),
      platform('testweb'),
      platform('validation', 'impex'),
      platform('catalog', 'validation'),
      platform('advancedsavedquery', 'catalog'),
      platform('comments', 'catalog'),
      platform('europe1', 'catalog'),
      platform('platformservices', 'paymentstandard', 'deliveryzone', 'europe1'),
      platform('hac', 'platformservices'),
      platform('oauth2commons', 'platformservices'),
      platform('authorizationserver', 'oauth2commons'),
      platform('resourceserver', 'oauth2commons'),
      platform('workflow', 'catalog', 'platformservices'),
    ];
    const shuffled = [...sapOrder].sort((a, b) => b.name.localeCompare(a.name));

    expect(computeLoadOrder(shuffled).order).toEqual(sapOrder.map((n) => n.name));
  });

  it('puts every platform extension before the others', () => {
    const { order } = computeLoadOrder([other('aardvark'), platform('core'), platform('zeta')]);
    expect(order).toEqual(['core', 'zeta', 'aardvark']);
  });

  it('takes the alphabetically first extension whose requirements are placed', () => {
    const { order } = computeLoadOrder([
      platform('core'),
      other('integrationservices'),
      other('inboundservices', 'integrationservices'),
      other('catalogsync', 'inboundservices'),
      other('marketing'),
    ]);
    expect(order).toEqual(['core', 'integrationservices', 'inboundservices', 'catalogsync', 'marketing']);
  });

  it('ignores requirements on extensions that are not loaded', () => {
    expect(computeLoadOrder([other('b', 'missing'), other('a')]).order).toEqual(['a', 'b']);
  });

  it('honours requiredbyall', () => {
    const { order } = computeLoadOrder([other('a'), { ...other('z'), requiredByAll: true }]);
    expect(order).toEqual(['z', 'a']);
  });

  it('reports cycles and still returns every extension', () => {
    const result = computeLoadOrder([other('c'), other('a', 'b'), other('b', 'a')]);
    expect(result.cyclic).toEqual(['a', 'b']);
    expect(result.order).toEqual(['c', 'a', 'b']);
  });
});
