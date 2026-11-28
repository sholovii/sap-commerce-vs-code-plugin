import { describe, expect, it } from 'vitest';
import { checkProcess, isProcessDefinition, parseProcessXml, processTargetAt } from './processXml';

const PROCESS = `<?xml version="1.0" encoding="utf-8"?>
<!-- Copyright -->
<process xmlns="http://www.hybris.de/xsd/processdefinition" start="checkOrder" name="order-process"
		processClass="de.hybris.platform.orderprocessing.model.OrderProcessModel" onError="error">
	<action id="checkOrder" bean="checkOrderAction">
		<transition name="OK" to="split"/>
		<transition name="NOK" to="error"/>
	</action>
	<split id="split">
		<targetNode name="waitForPayment"/>
		<targetNode name="notifyCustomer"/>
	</split>
	<wait id="waitForPayment" then="success" prependProcessCode="false">
		<case event="paymentResult">
			<choice id="paid" then="success"/>
			<choice id="failed" then="failure"/>
		</case>
		<timeout delay="PT12H" then="error"/>
	</wait>
	<notify id="notifyCustomer" then="success"><userGroup name="customers"><locmessage name="x" language="en"/></userGroup></notify>
	<scriptAction id="leftOver"><script type="javascript">'OK'</script><transition name="OK" to="success"/></scriptAction>
	<end id="error" state="ERROR">Order not placed.</end>
	<end id="success" state="SUCCEEDED">Order placed.</end>
</process>
`;

describe('process definitions', () => {
  it('are recognized by their root element, whatever the file is called', () => {
    expect(isProcessDefinition(PROCESS)).toBe(true);
    expect(isProcessDefinition('<beans xmlns="http://www.springframework.org/schema/beans"><process/></beans>')).toBe(false);
    expect(isProcessDefinition('<process start="a" name="b"/>')).toBe(false);
  });

  it('read nodes, beans and where transitions lead', () => {
    const definition = parseProcessXml(PROCESS)!;
    expect(definition.name?.value).toBe('order-process');
    expect(definition.nodes.map((n) => `${n.kind}:${n.id.value}`)).toEqual([
      'action:checkOrder',
      'split:split',
      'wait:waitForPayment',
      'notify:notifyCustomer',
      'scriptAction:leftOver',
      'end:error',
      'end:success',
    ]);
    expect(definition.nodes[0]!.bean?.value).toBe('checkOrderAction');
    expect(definition.references.map((r) => `${r.role}:${r.from ?? ''}:${r.label ?? ''}→${r.value}`)).toEqual([
      'start::→checkOrder',
      'onError::→error',
      'transition:checkOrder:OK→split',
      'transition:checkOrder:NOK→error',
      'targetNode:split:→waitForPayment',
      'targetNode:split:→notifyCustomer',
      'then:waitForPayment:then→success',
      'choice:waitForPayment:paid→success',
      'choice:waitForPayment:failed→failure',
      'timeout:waitForPayment:timeout→error',
      'then:notifyCustomer:then→success',
      'transition:leftOver:OK→success',
    ]);
  });

  it('read what a wait waits for, its timeout, the script type, user groups and an end text', () => {
    const nodes = new Map(parseProcessXml(PROCESS)!.nodes.map((n) => [n.id.value, n]));
    expect(nodes.get('waitForPayment')).toMatchObject({ event: { name: 'paymentResult', cases: true }, timeout: 'PT12H' });
    expect(nodes.get('leftOver')?.scriptType).toBe('javascript');
    expect(nodes.get('notifyCustomer')?.userGroups).toEqual(['customers']);
    expect(nodes.get('success')?.message).toBe('Order placed.');
    const plain = parseProcessXml(PROCESS.replace(/<case[\s\S]*?<\/case>/, '<event>paid</event>'))!;
    expect(plain.nodes.find((n) => n.kind === 'wait')?.event).toEqual({ name: 'paid', cases: false });
  });

  it('find what the cursor is on', () => {
    const definition = parseProcessXml(PROCESS)!;
    const at = (needle: string, inside = 1) => processTargetAt(definition, PROCESS.indexOf(needle) + inside);
    expect(at('"split"/>', 2)).toMatchObject({ kind: 'node', name: 'split', declaration: false });
    expect(at('id="split"', 5)).toMatchObject({ kind: 'node', name: 'split', declaration: true });
    expect(at('checkOrderAction')).toMatchObject({ kind: 'bean', name: 'checkOrderAction' });
    expect(at('de.hybris.platform.orderprocessing')).toMatchObject({ kind: 'class', className: 'de.hybris.platform.orderprocessing.model.OrderProcessModel' });
    expect(at('name="order-process"', 2)).toBeUndefined();
  });

  it('report unknown and duplicate nodes, unknown beans and nodes nothing leads to', () => {
    const text = PROCESS.replace('<end id="success"', '<end id="error" state="FAILED">x</end>\n\t<end id="success"');
    const problems = checkProcess(parseProcessXml(text)!, { beanExists: (name) => name !== 'checkOrderAction' });
    expect(problems.map((p) => `${p.severity} ${p.code} ${text.slice(p.start, p.end)}`)).toEqual([
      'warning unknown-bean checkOrderAction',
      'error duplicate-node error',
      'error unknown-node failure',
      'hint unreachable-node leftOver',
    ]);
    expect(problems.find((p) => p.code === 'unknown-node')?.message).toBe('No node "failure" in this process');
  });

  it("say when the core context doesn't load the file, and then leave its beans alone", () => {
    const problems = checkProcess(parseProcessXml(PROCESS)!, { beanExists: () => false, loaded: { loaded: false, classpathPath: 'shop/process/order-process.xml' } });
    expect(problems.map((p) => `${p.severity} ${p.code} ${PROCESS.slice(p.start, p.end)}`)).toEqual([
      'info not-loaded order-process',
      'error unknown-node failure',
      'hint unreachable-node leftOver',
    ]);
    expect(problems[0]!.message).toContain('classpath:/shop/process/order-process.xml');
  });

  it("don't check beans when they aren't all known, nor empty values", () => {
    const text = PROCESS.replace('onError="error"', 'onError=""');
    expect(checkProcess(parseProcessXml(text)!).map((p) => p.code)).toEqual(['unknown-node', 'unreachable-node']);
  });
});
