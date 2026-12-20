/**
 * media-vision-handlers.mjs — MCP handler for `media_vision` (local OCR, contact sheets, mounts, sorting).
 */

import { text } from '../bridge-schemas.mjs';
import { loadMediaMounts, runVisionOperation } from '../../eval/vision-engine.mjs';

export async function handleMediaVision(name, args, ctx) {
  if (name !== 'media_vision') return null;
  const {
    entry, callRoot, registryRoot, isReadOnlyMountCall, workspaces,
    jailedPath, approve, isClosing, recordRecentMedia, setMediaMounts
  } = ctx;
  const visionAction = args.action ?? 'inspect';
  if (['inspect', 'contact_sheet', 'compare', 'curate_plan', 'mount_list'].includes(visionAction)) {
    if (!await approve(`media_vision ${visionAction} (${entry.workspace})`) || isClosing()) {
      throw Error('Owner denied or bridge shutting down');
    }
  }
  const visionOut = await runVisionOperation({
    action: visionAction,
    root: callRoot,
    registryRoot,
    workspaceName: entry.workspace,
    isReadOnlyMount: isReadOnlyMountCall,
    workspaces,
    jailedPath,
    approve,
    recordRecentMedia,
    args
  });
  if (['mount_add', 'mount_remove'].includes(visionAction)) {
    setMediaMounts(await loadMediaMounts(registryRoot));
  }
  if (visionAction === 'contact_sheet' && visionOut.b64Data) {
    return {
      content: [
        { type: 'image', data: visionOut.b64Data, mimeType: visionOut.mimeType || 'image/webp' },
        { type: 'text', text: JSON.stringify(visionOut) }
      ]
    };
  }
  return text(visionOut);
}
