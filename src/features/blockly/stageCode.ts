import type { SerializedBlock } from '../../data/challenges/starterWorkspace';
import type { Challenge } from '../../types/domain';
import { servoJoints } from '../robot/servoMapping';
import { BLOCK_FIELDS as fields, BLOCK_TYPES as types } from './blockConstants';
import { MAX_RUNTIME_COMMANDS } from './programCompiler';
import type { Program, ProgramNode } from './programTypes';

export function stageCode(program: Program, stage: Challenge): string {
  const axes = new Map(servoJoints(stage.robotConfig).map(joint => [joint.id, joint.servo!.axis]));
  function encode(node: ProgramNode): string {
    if (node.type === 'repeat') return `R${node.count}{${node.body.map(encode).join(' ')}}`;
    if (node.type === 'wait') return `W${node.durationMs}`;
    const axis = axes.get(node.jointId);
    if (!axis) throw new Error(`Unknown joint: ${node.jointId}`);
    return `${axis}${node.angleDeg}`;
  }
  return program.nodes.map(encode).join('\n');
}

// Only construct known blocks. Never load pasted Blockly JSON or execute clipboard text.
export function stageWorkspace(text: string, stage: Challenge): Record<string, unknown> {
  if (text.length > 32_768) throw new Error('Maximum code size: 32 KiB.');
  const joints = servoJoints(stage.robotConfig);
  const token = /([XYZBEWR])(\d+(?:\.\d)?)/iy;
  const code = text.trim();
  let at = 0;
  let count = 0;

  function fail(reason: string): never {
    const line = code.slice(0, at).split('\n').length;
    throw new Error(`${line}: ${reason} · ${code.slice(at, at + 14)}`);
  }

  function sequence(depth: number): { first: SerializedBlock; commands: number } {
    if (depth > 32) fail('Repeat depth > 32');
    let first: SerializedBlock | undefined;
    let last: SerializedBlock | undefined;
    let commands = 0;
    while (at < code.length && code[at] !== '}') {
      token.lastIndex = at;
      const match = token.exec(code);
      if (!match?.[1]) fail('X Y Z B E W R');
      const [, op, value] = match;
      const axis = op.toUpperCase();
      const n = Number(value);
      const id = `stage-${++count}`;
      let block: SerializedBlock;
      let end = token.lastIndex;
      if (axis === 'R') {
        if (!Number.isInteger(n) || n < 1 || n > 20 || code[end] !== '{') fail('R1{…} – R20{…}');
        at = end + 1;
        while (/\s/.test(code.charAt(at))) at++;
        const body = sequence(depth + 1);
        if (code[at] !== '}') fail('Missing }');
        end = at + 1;
        commands += n * body.commands;
        block = { id, type: types.repeat, fields: { [fields.count]: n }, inputs: { [fields.body]: { block: body.first } } };
      } else if (axis === 'W') {
        if (n > 5000 || n % 100 !== 0) fail('W0, W100, … W5000');
        block = { id, type: types.wait, fields: { [fields.duration]: n } };
        commands++;
      } else {
        const joint = joints.find(item => item.servo?.axis === axis);
        if (!joint) fail(axis);
        if (n < joint.minAngleDeg || n > joint.maxAngleDeg) {
          fail(`${axis}: ${joint.minAngleDeg}–${joint.maxAngleDeg}°`);
        }
        block = { id, type: types.setJointAngle, fields: { [fields.jointId]: joint.id, [fields.angle]: n } };
        commands++;
      }
      if (commands > MAX_RUNTIME_COMMANDS) fail(`> ${MAX_RUNTIME_COMMANDS} commands`);
      if (last) last.next = { block };
      else first = block;
      last = block;
      at = end;
      while (/\s/.test(code.charAt(at))) at++;
    }
    if (!first) fail('Empty program or repeat');
    return { first, commands };
  }

  const { first } = sequence(0);
  if (at !== code.length) fail('Unexpected }');
  return { blocks: { languageVersion: 0, blocks: [{ ...first, x: 40, y: 40 }] } };
}
