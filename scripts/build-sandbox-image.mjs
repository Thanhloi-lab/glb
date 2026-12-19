#!/usr/bin/env node
import { ensureSandboxImagePinned } from '../src/platform/docker-readiness.mjs';

const digest = await ensureSandboxImagePinned();
console.log('[Computer MCP] Docker sandbox image built & pinned in sandbox-image/image-lock.json:', digest);
