#!/usr/bin/env node
/**
 * Syncs `project/postman/` (collection + local/prod environments) into
 * `project/yaak/` using Yaak's native Directory Sync YAML format (`yaak.<id>.yaml`).
 *
 * Deterministic IDs & timestamps ensure re-running produces zero noisy diffs.
 * Zero external dependencies (Node built-ins only).
 */

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_DIR = path.resolve(__dirname, '..');
const POSTMAN_DIR = path.join(PROJECT_DIR, 'postman');
const YAAK_DIR = path.join(PROJECT_DIR, 'yaak');

const WORKSPACE_ID = 'wk_lexide0001';
const BASE_ENV_ID = 'ev_lexidebase';
const LOCAL_ENV_ID = 'ev_lexideloc1';
const PROD_ENV_ID = 'ev_lexideprd1';
const FIXED_TIMESTAMP = '2026-01-01T00:00:00';

const POSTMAN_DYNAMIC_VARS = {
    $guid: 'uuid.v4()',
    $randomUUID: 'uuid.v4()',
    $timestamp: 'timestamp.unix()',
    $isoTimestamp: 'timestamp.iso8601()',
    $randomInt: "random.range(min='0',max='1000',decimals='0')",
};

function shortHash(input) {
    return createHash('sha256').update(input).digest('hex').slice(0, 10);
}

function convertTemplateSyntax(value) {
    if (typeof value === 'string') {
        return value.replace(/{{\s*(_\.)?([^}]*)\s*}}/g, (_m, _dot, expr) => {
            const name = String(expr).trim();
            if (Object.hasOwn(POSTMAN_DYNAMIC_VARS, name)) {
                return `\${[${POSTMAN_DYNAMIC_VARS[name]}]}`;
            }
            return `\${[${name.replace(/^vault:/, '')}]}`;
        });
    }
    if (Array.isArray(value)) {
        return value.map(convertTemplateSyntax);
    }
    if (value && typeof value === 'object') {
        return Object.fromEntries(
            Object.entries(value).map(([k, v]) => [k, convertTemplateSyntax(v)])
        );
    }
    return value;
}

function toYamlScalar(val) {
    if (val === null || val === undefined) return 'null';
    if (typeof val === 'boolean') return val ? 'true' : 'false';
    if (typeof val === 'number') return Number.isFinite(val) ? String(val) : 'null';
    if (typeof val === 'string') return JSON.stringify(val);
    return JSON.stringify(val);
}

function toYaml(value, indent = 0) {
    const pad = ' '.repeat(indent);
    if (Array.isArray(value)) {
        if (value.length === 0) return '[]';
        return value
            .map((item) => {
                if (item && typeof item === 'object' && !Array.isArray(item)) {
                    const entries = Object.entries(item).filter(([, v]) => v !== undefined);
                    if (entries.length === 0) return `${pad}- {}`;
                    const [firstKey, firstVal] = entries[0];
                    const firstLine = `${pad}- ${firstKey}: ${formatChild(firstVal, indent + 2)}`;
                    const restLines = entries
                        .slice(1)
                        .map(([k, v]) => `${pad}  ${k}: ${formatChild(v, indent + 2)}`);
                    return [firstLine, ...restLines].join('\n');
                }
                return `${pad}- ${formatChild(item, indent + 2)}`;
            })
            .join('\n');
    }
    if (value && typeof value === 'object') {
        const entries = Object.entries(value).filter(([, v]) => v !== undefined);
        if (entries.length === 0) return '{}';
        return entries
            .map(([k, v]) => `${pad}${k}: ${formatChild(v, indent)}`)
            .join('\n');
    }
    return toYamlScalar(value);
}

function formatChild(val, parentIndent) {
    if (Array.isArray(val)) {
        if (val.length === 0) return '[]';
        return `\n${toYaml(val, parentIndent + 2)}`;
    }
    if (val && typeof val === 'object') {
        const entries = Object.entries(val).filter(([, v]) => v !== undefined);
        if (entries.length === 0) return '{}';
        return `\n${toYaml(val, parentIndent + 2)}`;
    }
    return toYamlScalar(val);
}

function convertBody(rawBody) {
    if (!rawBody || typeof rawBody !== 'object') {
        return { headers: [], bodyType: null, body: {} };
    }

    if (rawBody.mode === 'raw') {
        const isJson = rawBody.options?.raw?.language === 'json';
        return {
            headers: isJson
                ? [{ enabled: true, name: 'Content-Type', value: 'application/json' }]
                : [],
            bodyType: isJson ? 'application/json' : 'other',
            body: { text: convertTemplateSyntax(rawBody.raw ?? '') },
        };
    }

    if (rawBody.mode === 'formdata') {
        const form = (rawBody.formdata ?? []).map((f) => {
            if (f.type === 'file' || f.src != null) {
                return {
                    enabled: !f.disabled,
                    contentType: f.contentType ?? null,
                    name: f.key ?? '',
                    file: f.src ? `../postman/${f.src}` : '',
                };
            }
            return {
                enabled: !f.disabled,
                name: f.key ?? '',
                value: convertTemplateSyntax(f.value ?? ''),
            };
        });
        return {
            headers: [{ enabled: true, name: 'Content-Type', value: 'multipart/form-data' }],
            bodyType: 'multipart/form-data',
            body: { form },
        };
    }

    throw new Error(`Unsupported Postman body mode: ${String(rawBody.mode)}`);
}

function convertDescription(rawDesc) {
    if (rawDesc == null) return '';
    if (typeof rawDesc === 'string') return rawDesc;
    if (typeof rawDesc === 'object' && rawDesc.content != null) return String(rawDesc.content);
    return String(rawDesc);
}

function main() {
    const collectionPath = path.join(POSTMAN_DIR, 'lexide-backend.postman_collection.json');
    const localEnvPath = path.join(POSTMAN_DIR, 'lexide-local.postman_environment.json');
    const prodEnvPath = path.join(POSTMAN_DIR, 'lexide-prod.postman_environment.json');

    const collection = JSON.parse(fs.readFileSync(collectionPath, 'utf8'));
    const localEnv = JSON.parse(fs.readFileSync(localEnvPath, 'utf8'));
    const prodEnv = JSON.parse(fs.readFileSync(prodEnvPath, 'utf8'));

    const models = [];

    // 1. Workspace
    models.push({
        type: 'workspace',
        model: 'workspace',
        id: WORKSPACE_ID,
        createdAt: FIXED_TIMESTAMP,
        updatedAt: FIXED_TIMESTAMP,
        authentication: {},
        authenticationType: null,
        description: convertDescription(collection.info?.description),
        headers: [],
        name: collection.info?.name ?? 'LexIDE API',
        encryptionKeyChallenge: null,
        settingValidateCertificates: true,
        settingFollowRedirects: true,
        settingRequestTimeout: 0,
        settingSendCookies: true,
        settingStoreCookies: true,
    });

    // 2. Base Environment (Global Variables from collection.variable)
    models.push({
        type: 'environment',
        model: 'environment',
        id: BASE_ENV_ID,
        workspaceId: WORKSPACE_ID,
        createdAt: FIXED_TIMESTAMP,
        updatedAt: FIXED_TIMESTAMP,
        name: 'Global Variables',
        public: true,
        parentModel: 'workspace',
        parentId: null,
        variables: (collection.variable ?? []).map((v) => ({
            enabled: true,
            name: v.key,
            value: convertTemplateSyntax(v.value ?? ''),
        })),
        color: null,
        sortPriority: 0.0,
    });

    // 3. Sub-environments (Local & Production)
    const subEnvs = [
        { id: LOCAL_ENV_ID, env: localEnv, sortPriority: 1000.0 },
        { id: PROD_ENV_ID, env: prodEnv, sortPriority: 2000.0 },
    ];
    for (const { id, env, sortPriority } of subEnvs) {
        models.push({
            type: 'environment',
            model: 'environment',
            id,
            workspaceId: WORKSPACE_ID,
            createdAt: FIXED_TIMESTAMP,
            updatedAt: FIXED_TIMESTAMP,
            name: env.name,
            public: true,
            parentModel: 'environment',
            parentId: null,
            variables: (env.values ?? []).map((v) => ({
                enabled: v.enabled !== false,
                name: v.key,
                value: convertTemplateSyntax(v.value ?? ''),
            })),
            color: null,
            sortPriority,
        });
    }

    // 4. Folders & HTTP Requests
    let sortIndex = 0;
    const reqOccurrences = new Map();

    function walkItems(items, parentFolderId, folderPath) {
        for (const item of items) {
            if (Array.isArray(item.item)) {
                const currentPath = folderPath ? `${folderPath}/${item.name}` : item.name;
                const folderId = `fl_${shortHash(`folder:${currentPath}`)}`;
                models.push({
                    type: 'folder',
                    model: 'folder',
                    id: folderId,
                    createdAt: FIXED_TIMESTAMP,
                    updatedAt: FIXED_TIMESTAMP,
                    workspaceId: WORKSPACE_ID,
                    folderId: parentFolderId,
                    authentication: {},
                    authenticationType: null,
                    description: convertDescription(item.description),
                    headers: [],
                    name: item.name,
                    sortPriority: sortIndex++ * 1000.0,
                });
                walkItems(item.item, folderId, currentPath);
            } else if (item.request) {
                const r = item.request;
                if (typeof r.url !== 'string') {
                    throw new Error(`Expected string URL for request "${item.name}"`);
                }
                const key = `${folderPath}/${item.name}`;
                const occ = reqOccurrences.get(key) ?? 0;
                reqOccurrences.set(key, occ + 1);

                const reqId = `rq_${shortHash(`request:${key}#${occ}`)}`;
                const bodyPatch = convertBody(r.body);
                const headers = (r.header ?? []).map((h) => ({
                    enabled: !h.disabled,
                    name: h.key,
                    value: convertTemplateSyntax(h.value ?? ''),
                }));
                for (const bh of bodyPatch.headers) {
                    if (!headers.some((h) => h.name.toLowerCase() === bh.name.toLowerCase())) {
                        headers.push(bh);
                    }
                }

                models.push({
                    type: 'http_request',
                    model: 'http_request',
                    id: reqId,
                    createdAt: FIXED_TIMESTAMP,
                    updatedAt: FIXED_TIMESTAMP,
                    workspaceId: WORKSPACE_ID,
                    folderId: parentFolderId,
                    authentication: {},
                    authenticationType: null,
                    body: bodyPatch.body,
                    bodyType: bodyPatch.bodyType,
                    description: convertDescription(r.description),
                    headers,
                    method: typeof r.method === 'string' ? r.method : 'GET',
                    name: item.name,
                    sortPriority: sortIndex++ * 1000.0,
                    url: convertTemplateSyntax(r.url),
                    urlParameters: [],
                });
            }
        }
    }

    walkItems(collection.item ?? [], null, '');

    // Ensure project/yaak/ exists and remove stale yaak.*.yaml files
    fs.mkdirSync(YAAK_DIR, { recursive: true });
    for (const entry of fs.readdirSync(YAAK_DIR)) {
        if (entry.startsWith('yaak.') && entry.endsWith('.yaml')) {
            fs.unlinkSync(path.join(YAAK_DIR, entry));
        }
    }

    for (const model of models) {
        const filename = `yaak.${model.id}.yaml`;
        const yamlContent = `${toYaml(model)}\n`;
        fs.writeFileSync(path.join(YAAK_DIR, filename), yamlContent, 'utf8');
    }

    console.log(`Synced ${models.length} Yaak resources into ${path.relative(PROJECT_DIR, YAAK_DIR)}/`);
}

main();
