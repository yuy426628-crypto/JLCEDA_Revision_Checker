import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

function cli(args) {
  const proc = spawnSync('lceda-pro.exe', args, {
    encoding: 'utf8', windowsHide: true, maxBuffer: 32 * 1024 * 1024, timeout: 160000
  });
  if (proc.error) throw proc.error;
  if (proc.status !== 0) throw new Error(`CLI ${args[0]} 退出码 ${proc.status}：${proc.stderr || proc.stdout.slice(0, 800)}`);
  const response = JSON.parse(proc.stdout);
  if (response.ok !== true) throw new Error(JSON.stringify(response.error));
  return response.value;
}

export function readEditorSession(index, readEditor) {
  const previous = cli(['session', 'list']).map(s => s.sessionId);
  const created = cli(['open', '--path', index, '--headless', 'true']);
  const session = created.sessionId;
  if (!session || previous.includes(session) || created.headless !== true) throw new Error('未取得新的独立后台会话');
  try {
    const info = cli(['session', 'list']).find(s => s.sessionId === session);
    if (!info?.path || resolve(info.path) !== index) throw new Error('实际工程路径不匹配');
    return cli(['invoke', '--session', session, '--ext-uuid', 'eda', '--timeout', '150000',
      '--code', 'return await (' + readEditor.toString() + ')();']);
  } finally {
    cli(['session', 'close', '--session', session, '--destroy']);
  }
}
