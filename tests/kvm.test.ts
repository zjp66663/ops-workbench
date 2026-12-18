import test from 'node:test';
import assert from 'node:assert/strict';
import { parseKvmConfigXml } from '../server/src/kvm.ts';

test('parseKvmConfigXml reads current and maximum CPU/memory', () => {
  const xml = `
    <domain type='kvm'>
      <vcpu placement='static' current='4'>48</vcpu>
      <maxMemory slots='64' unit='KiB'>130755584</maxMemory>
      <memory unit='MiB'>4096</memory>
      <currentMemory unit='MiB'>4096</currentMemory>
    </domain>
  `;
  const config = parseKvmConfigXml(xml);
  assert.equal(config.vcpusCurrent, 4);
  assert.equal(config.vcpusMax, 48);
  assert.equal(config.memoryKb, 4096 * 1024);
  assert.equal(config.maxMemoryKb, 130755584);
});

test('parseKvmConfigXml falls back to vcpu text without current attribute', () => {
  const xml = `<domain><vcpu>8</vcpu><memory unit='KiB'>2097152</memory></domain>`;
  const config = parseKvmConfigXml(xml);
  assert.equal(config.vcpusCurrent, 8);
  assert.equal(config.vcpusMax, 8);
  assert.equal(config.memoryKb, 2097152);
  assert.equal(config.maxMemoryKb, 2097152);
});
