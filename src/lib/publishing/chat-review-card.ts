export const chatReviewCard = String.raw`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Review Sightings drafts</title>
<style>
  :root { color-scheme: light dark; font: 15px/1.45 system-ui, sans-serif; }
  body { margin: 0; padding: 16px; }
  h1 { font-size: 18px; margin: 0; }
  p { white-space: pre-wrap; overflow-wrap: anywhere; margin: 8px 0 12px; }
  article { margin-top: 16px; border: 1px solid GrayText; border-radius: 12px; padding: 12px; }
  article h2 { font-size: 16px; margin: 0; }
  video, img { display: block; max-height: 48vh; max-width: 100%; margin: 10px auto; border-radius: 8px; }
  button { background: ButtonFace; color: ButtonText; font: inherit; font-weight: 600; border: 1px solid GrayText; border-radius: 7px; padding: 7px 12px; cursor: pointer; }
  button[disabled] { color: GrayText; cursor: default; }
</style>
</head>
<body>
<h1>Review Sightings drafts</h1>
<p id="intro">Approving a version leaves it ready for Harry to schedule or publish when you ask.</p>
<main id="drafts" aria-label="Drafts to review"></main>
<script>
  const drafts = document.querySelector('#drafts');
  const requests = new Map();
  let serial = 0;
  let rendered = false;
  const send = (message) => window.parent.postMessage({jsonrpc:'2.0', ...message}, '*');
  function call(method, params) {
    return new Promise((resolve, reject) => {
      const id = ++serial;
      const timeout = window.setTimeout(() => {
        requests.delete(id);
        reject(new Error('The review card timed out.'));
      }, 15000);
      requests.set(id, (reply) => {
        window.clearTimeout(timeout);
        if (reply.error) reject(new Error(reply.error.message));
        else resolve(reply.result);
      });
      send({ id, method, params });
    });
  }
  function add(parent, tag, text) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    parent.append(node);
    return node;
  }
  function render(result, invoke) {
    const review = result?._meta?.publishingReview;
    if (rendered || !Array.isArray(review)) return;
    rendered = true;
    for (const item of review) {
      const row = item.row;
      const card = add(drafts, 'article');
      add(card, 'h2', row.destination.channelLabel + ' · ' + row.destination.accountLabel);
      add(card, 'p', 'Account ' + row.destination.accountId);
      if (row.title) add(card, 'strong', row.title);
      add(card, 'p', row.caption);
      if (row.link) add(card, 'p', row.link);
      const media = add(card, row.mediaKind === 'video' ? 'video' : 'img');
      media.src = item.media;
      if (media instanceof HTMLVideoElement) {
        media.controls = true;
        media.playsInline = true;
        media.preload = 'metadata';
      } else {
        media.alt = 'Exact photo in this draft';
      }
      const button = add(card, 'button', 'Approve this version');
      const status = add(card, 'p');
      status.setAttribute('role', 'status');
      button.addEventListener('click', async (event) => {
        if (!event.isTrusted) return;
        button.disabled = true;
        status.textContent = 'Saving approval…';
        try {
          const reply = await invoke({
            id: row.id, revision: row.revision, approval: item.approval
          });
          if (reply?.structuredContent?.draft?.status !== 'approved')
            throw new Error(reply?.content?.[0]?.text || 'Approval could not be confirmed.');
          status.textContent = 'Approved. This draft is still unscheduled.';
          button.textContent = 'Approved';
        } catch (error) {
          status.textContent = error.message || 'Ask Harry to reopen this draft.';
          button.disabled = false;
        }
      });
    }
  }
  window.addEventListener('message', (event) => {
    if (event.source !== window.parent || event.data?.jsonrpc !== '2.0') return;
    const message = event.data;
    if (requests.has(message.id)) {
      const resolve = requests.get(message.id);
      requests.delete(message.id);
      resolve(message);
    } else if (message.method === 'ui/notifications/tool-result') {
      render(message.params, (args) => call('tools/call', { name: 'approve_publishing_from_card', arguments: args }));
    }
  });
  call('ui/initialize', {
    appInfo: { name: 'Sightings publishing review', version: '1.0.0' },
    appCapabilities: {}, protocolVersion: '2026-01-26'
  }).then(() => {
    send({ method: 'ui/notifications/initialized' });
    new ResizeObserver(() => {
      send({method:'ui/notifications/size-changed', params:{ height:document.body.scrollHeight }});
    }).observe(document.body);
  }).catch(() => {
    const legacy = window.openai;
    if (!legacy?.callTool) return;
    const show = () => {
      const meta = legacy.toolResponseMetadata;
      render(meta?.mcp_tool_result ?? meta?.call_tool_result ?? { _meta: meta },
        (args) => legacy.callTool('approve_publishing_from_card', args));
    };
    window.addEventListener('openai:set_globals', show);
    show();
  });
</script>
</body>
</html>`
