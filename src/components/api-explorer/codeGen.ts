import type { ExplorerEndpoint } from '@/src/data/apiExplorer';

export interface CodeGenInput {
  endpoint: ExplorerEndpoint;
  baseUrl: string;
  pathValues: Record<string, string>;
  queryValues: Record<string, unknown>;
  bodyValues: Record<string, unknown>;
  selectedFileName?: string | null;
}

export function buildResolvedPath(
  endpoint: ExplorerEndpoint,
  pathValues: Record<string, string>,
  queryValues: Record<string, unknown>
): string {
  let resolved = endpoint.path;
  for (const p of endpoint.params.filter((item) => item.in === 'path')) {
    const val = String(pathValues[p.name] ?? p.example ?? `your_${p.name}`).trim();
    resolved = resolved.replace(
      `:${p.name}`,
      encodeURIComponent(val || `your_${p.name}`)
    );
  }

  const qs = new URLSearchParams();
  for (const p of endpoint.params.filter((item) => item.in === 'query')) {
    const raw = queryValues[p.name];
    if (raw === undefined || raw === null || raw === '') continue;
    qs.set(p.name, String(raw));
  }
  const queryStr = qs.toString();
  return queryStr ? `${resolved}?${queryStr}` : resolved;
}

function buildBodyObject(
  endpoint: ExplorerEndpoint,
  bodyValues: Record<string, unknown>
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!endpoint.bodySchema) return out;
  for (const field of endpoint.bodySchema) {
    if (field.type === 'file') continue;
    const val = bodyValues[field.name];
    if (val === undefined || val === null || val === '') continue;
    out[field.name] = val;
  }
  return out;
}

function toPythonLiteral(val: unknown, indent = 0): string {
  if (val === null || val === undefined) return 'None';
  if (typeof val === 'boolean') return val ? 'True' : 'False';
  if (typeof val === 'number') return String(val);
  if (typeof val === 'string') return JSON.stringify(val);
  if (Array.isArray(val)) {
    return `[${val.map((v) => toPythonLiteral(v, indent)).join(', ')}]`;
  }
  if (typeof val === 'object') {
    const pad = ' '.repeat(indent + 4);
    const closePad = ' '.repeat(indent);
    const items = Object.entries(val as Record<string, unknown>).map(
      ([k, v]) => `${pad}${JSON.stringify(k)}: ${toPythonLiteral(v, indent + 4)}`
    );
    return items.length ? `{\n${items.join(',\n')},\n${closePad}}` : '{}';
  }
  return JSON.stringify(val);
}

export function generateCurlCode(input: CodeGenInput): string {
  const { endpoint, baseUrl, pathValues, queryValues, bodyValues, selectedFileName } = input;
  const fullPath = buildResolvedPath(endpoint, pathValues, queryValues);
  const url = `${baseUrl.replace(/\/+$/, '')}${fullPath}`;

  if (endpoint.unauthenticated) {
    return `curl "${url}"`;
  }

  if (endpoint.isMultipart) {
    const filename = selectedFileName || 'document.pdf';
    const parts = [
      `curl -X POST "${url}"`,
      `  -H "Authorization: Bearer $ORIGINZERO_API_KEY"`,
      `  -F "file=@./${filename}"`,
    ];
    if (bodyValues.sourceType) {
      parts.push(`  -F "sourceType=${String(bodyValues.sourceType)}"`);
    }
    if (bodyValues.projectId) {
      parts.push(`  -F "projectId=${String(bodyValues.projectId)}"`);
    }
    return parts.join(' \\\n');
  }

  const bodyObj = buildBodyObject(endpoint, bodyValues);
  const hasJsonBody = endpoint.method === 'POST' && Object.keys(bodyObj).length > 0;
  const lines = [
    endpoint.method === 'GET' ? `curl "${url}"` : `curl -X ${endpoint.method} "${url}"`,
    `  -H "Authorization: Bearer $ORIGINZERO_API_KEY"`,
  ];

  if (hasJsonBody) {
    lines.push(`  -H "Content-Type: application/json"`);
    lines.push(`  -d '${JSON.stringify(bodyObj, null, 2)}'`);
  }

  return lines.join(' \\\n');
}

export function generateTypeScriptCode(input: CodeGenInput): string {
  const { endpoint, baseUrl, pathValues, queryValues, bodyValues, selectedFileName } = input;
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const fullPath = buildResolvedPath(endpoint, pathValues, queryValues);
  const bodyObj = buildBodyObject(endpoint, bodyValues);

  if (endpoint.unauthenticated) {
    return `const res = await fetch('${cleanBase}${fullPath}');\nconst data = await res.json();\nconsole.log(data);`;
  }

  if (!endpoint.sdkMethodTs) {
    return `const res = await fetch('${cleanBase}${fullPath}', {\n  method: '${endpoint.method}',\n  headers: {\n    Authorization: \`Bearer \${process.env.ORIGINZERO_API_KEY}\`,\n  },\n});\n\nconst data = await res.json();\nconsole.log(data);`;
  }

  const header = `import { OriginZeroClient } from './sdk/typescript/originzeroClient';\n\nconst client = new OriginZeroClient({\n  baseUrl: '${cleanBase}',\n  apiKey: process.env.ORIGINZERO_API_KEY!,\n});\n`;

  switch (endpoint.id) {
    case 'spaces-delete': {
      const spaceId = String(pathValues.spaceId || 'spc_123');
      return `${header}\nconst result = await client.deleteSpace(${JSON.stringify(spaceId)});\nconsole.log(result);`;
    }
    case 'vault-upload': {
      const filename = selectedFileName || 'document.pdf';
      return `import { readFile } from 'node:fs/promises';\n${header}\nconst bytes = await readFile('./${filename}');\nconst result = await client.uploadVaultFile({\n  file: new Blob([bytes]),\n  filename: ${JSON.stringify(filename)},\n  sourceType: ${JSON.stringify(String(bodyValues.sourceType || 'upload'))},\n});\nconsole.log(result);`;
    }
    case 'workspaces-chat': {
      const workspaceId = String(pathValues.workspaceId || 'ws_finance');
      const chatPayload: Record<string, unknown> = {
        message: String(bodyValues.question || 'Summarize our key policies.'),
      };
      if (bodyValues.conversationId) {
        chatPayload.conversationId = bodyValues.conversationId;
      }
      return `${header}\nconst result = await client.chatWorkspace(${JSON.stringify(workspaceId)}, ${JSON.stringify(chatPayload, null, 2)});\nconsole.log(result);`;
    }
    default: {
      const arg =
        endpoint.method === 'GET'
          ? Object.fromEntries(
              Object.entries(queryValues).filter(([, v]) => v !== undefined && v !== '')
            )
          : bodyObj;
      const hasArg = Object.keys(arg).length > 0;
      return `${header}\nconst result = await client.${endpoint.sdkMethodTs}(${
        hasArg ? JSON.stringify(arg, null, 2) : ''
      });\nconsole.log(result);`;
    }
  }
}

export function generatePythonCode(input: CodeGenInput): string {
  const { endpoint, baseUrl, pathValues, queryValues, bodyValues, selectedFileName } = input;
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const fullPath = buildResolvedPath(endpoint, pathValues, queryValues);
  const bodyObj = buildBodyObject(endpoint, bodyValues);

  if (endpoint.unauthenticated) {
    return `import json\nimport urllib.request\n\nwith urllib.request.urlopen("${cleanBase}${fullPath}") as resp:\n    print(json.loads(resp.read().decode("utf-8")))`;
  }

  if (!endpoint.sdkMethodPy) {
    return `import json\nimport os\nimport urllib.request\n\nreq = urllib.request.Request(\n    "${cleanBase}${fullPath}",\n    headers={"Authorization": f"Bearer {os.environ['ORIGINZERO_API_KEY']}"},\n    method="${endpoint.method}",\n)\nwith urllib.request.urlopen(req) as resp:\n    print(json.loads(resp.read().decode("utf-8")))`;
  }

  const header = `import os\nfrom sdk.python.originzero_client import OriginZeroClient\n\nclient = OriginZeroClient(\n    base_url="${cleanBase}",\n    api_key=os.environ["ORIGINZERO_API_KEY"],\n)\n`;

  switch (endpoint.id) {
    case 'spaces-delete': {
      const spaceId = String(pathValues.spaceId || 'spc_123');
      return `${header}\nresult = client.delete_space(${JSON.stringify(spaceId)})\nprint(result)`;
    }
    case 'vault-upload': {
      const filename = selectedFileName || 'document.pdf';
      return `${header}\nwith open(${JSON.stringify(filename)}, "rb") as f:\n    result = client.upload_vault_file(\n        filename=${JSON.stringify(filename)},\n        content=f.read(),\n        source_type=${JSON.stringify(String(bodyValues.sourceType || 'upload'))},\n    )\nprint(result)`;
    }
    case 'workspaces-chat': {
      const workspaceId = String(pathValues.workspaceId || 'ws_finance');
      const conv = bodyValues.conversationId
        ? `, conversation_id=${JSON.stringify(String(bodyValues.conversationId))}`
        : '';
      return `${header}\nresult = client.chat_workspace(\n    ${JSON.stringify(workspaceId)},\n    message=${JSON.stringify(String(bodyValues.question || 'Summarize our key policies.'))}${conv},\n)\nprint(result)`;
    }
    case 'retrieve': {
      return `${header}\nresult = client.retrieve_url(\n    url=${JSON.stringify(String(bodyObj.url || 'https://example.com'))},\n    policy=${JSON.stringify(String(bodyObj.policy || 'balanced'))},\n    bypass_cache=${toPythonLiteral(Boolean(bodyObj.bypassCache))},\n    allow_browser=${toPythonLiteral(bodyObj.allowBrowser !== false)},\n)\nprint(result)`;
    }
    case 'retrieval-search': {
      const args = [
        `query=${JSON.stringify(String(bodyObj.query || 'What is our refund policy?'))}`,
        `mode=${JSON.stringify(String(bodyObj.mode || 'hybrid'))}`,
        `top_k=${Number(bodyObj.topK || 5)}`,
      ];
      if (Array.isArray(bodyObj.spaceIds) && bodyObj.spaceIds.length > 0) {
        args.push(`space_ids=${toPythonLiteral(bodyObj.spaceIds)}`);
      }
      return `${header}\nresult = client.search_hybrid(\n    ${args.join(',\n    ')},\n)\nprint(result)`;
    }
    case 'spaces-create': {
      return `${header}\nresult = client.create_space(\n    name=${JSON.stringify(String(bodyObj.name || 'Product Documentation'))},\n    description=${JSON.stringify(String(bodyObj.description || ''))},\n)\nprint(result)`;
    }
    default: {
      const args = Object.entries(queryValues)
        .filter(([, v]) => v !== undefined && v !== '')
        .map(([k, v]) => {
          const snake = k.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`);
          return `${snake}=${toPythonLiteral(v)}`;
        });
      return `${header}\nresult = client.${endpoint.sdkMethodPy}(${args.join(', ')})\nprint(result)`;
    }
  }
}
