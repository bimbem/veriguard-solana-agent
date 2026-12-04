const state = {
  mode: 'treasury',
  presets: null,
  connectedWallet: null,
  lastTreasuryResult: null,
  lastSwapResult: null,
  lastDueDiligenceResult: null,
  activeBrief: null,
  activeVault: [],
  selectedCiteId: null,
  selectedCallId: null,
  selectedJsonKeyHint: null,
  expandedVaultCalls: new Set(),
};

function escapeHtml(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmtUsd(val) {
  const num = Number(val || 0);
  const abs = Math.abs(num);
  const formatted = abs.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return num < 0 ? `-$${formatted}` : `$${formatted}`;
}

function fmtUsdCompact(val) {
  const num = Number(val || 0);
  const abs = Math.abs(num);
  const sign = num < 0 ? '-' : '';
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${sign}$${(abs / 1e3).toFixed(1)}K`;
  return `${sign}$${abs.toFixed(2)}`;
}

async function apiJson(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.message || data.error || `HTTP ${res.status}`);
  }
  return data;
}

function updateDataModeIndicator(dataMode) {
  const el = document.getElementById('data-mode-label');
  if (!el) return;
  if (dataMode === 'live-pro-api') {
    el.textContent = 'LIVE COINGECKO API';
  } else if (dataMode === 'hybrid-live-coingecko') {
    el.textContent = 'HYBRID LIVE + SNAPSHOT';
  } else {
    el.textContent = 'SAMPLE SNAPSHOT';
  }
}

function setLoading(buttonId, loading, label) {
  const btn = document.getElementById(buttonId);
  if (!btn) return;
  if (!btn.dataset.origLabel) {
    btn.dataset.origLabel = btn.textContent;
  }
  btn.disabled = loading;
  btn.textContent = loading ? label : btn.dataset.origLabel;
}

function renderGateBanner(brief) {
  const banner = document.getElementById('gate-banner');
  const title = document.getElementById('gate-title');
  const meta = document.getElementById('gate-meta');
  const badge = document.getElementById('brief-status-badge');
  const restoreBtn = document.getElementById('btn-restore-verified');

  if (!brief) return;

  if (brief.status === 'VERIFIED') {
    banner.className = 'vg-gate-banner is-verified';
    title.textContent = `VERIFIED · ${brief.citationCount} claims cryptographically bound to SHA-256 EvidenceVault`;
    const llmNote = brief.llmGuardrailCaughtViolation
      ? ` | LLM Draft Intercepted & Restored: ${brief.llmGuardrailCaughtViolation}`
      : '';
    meta.textContent = `Synthesis: ${brief.synthesisMode} | Tamper-Proof Brief SHA-256: ${brief.tamperProofHash}${llmNote}`;
    badge.className = 'vg-badge vg-badge-emerald mono';
    badge.textContent = 'VERIFIED';
    restoreBtn.classList.add('is-hidden');
  } else {
    banner.className = 'vg-gate-banner is-blocked';
    title.textContent = brief.errorBanner || 'VERIFICATION_BLOCKED';
    meta.textContent = `Rejected ${brief.violations.length} ungrounded/tampered claim(s) | Brief SHA-256: ${brief.tamperProofHash}`;
    badge.className = 'vg-badge vg-badge-rose mono';
    badge.textContent = 'BLOCKED';
    restoreBtn.classList.remove('is-hidden');
  }
}

function renderTrace(trace) {
  const list = document.getElementById('trace-list');
  const meta = document.getElementById('trace-meta');
  if (!Array.isArray(trace)) return;
  const totalMs = trace.reduce((sum, s) => sum + Number(s.durationMs || 0), 0);
  meta.textContent = `${trace.length} steps · ${totalMs} ms total`;

  list.innerHTML = trace
    .map((step) => {
      const cls =
        step.status === 'blocked' ? 'is-blocked' : step.status === 'warn' ? 'is-warn' : '';
      return `
        <div class="vg-trace-item">
          <div class="vg-trace-left">
            <span class="vg-step-num ${cls}">${step.stepNumber}</span>
            <div>
              <div><strong>${escapeHtml(step.title)}</strong></div>
              <div class="vg-trace-summary">${escapeHtml(step.summary)}</div>
            </div>
          </div>
          <span class="mono vg-muted">${step.durationMs} ms</span>
        </div>
      `;
    })
    .join('');
}

function renderInlineBriefText(text, violations) {
  let html = escapeHtml(text);
  html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/`([^`]+)`/g, '<code>$1</code>');

  if (Array.isArray(violations) && violations.length > 0) {
    for (const v of violations) {
      if (v.offendingToken) {
        const escapedTok = escapeHtml(v.offendingToken).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        html = html.replace(
          new RegExp(escapedTok, 'g'),
          `<span class="vg-offending-chip" title="${escapeHtml(v.code)}">${escapeHtml(v.offendingToken)}</span>`,
        );
      }
    }
  }
  return html;
}

function renderBriefSegments(brief) {
  const container = document.getElementById('brief-body');
  if (!brief) return;

  // Group AST segments into lines so headings & bullets render crisply
  const lines = [[]];
  for (const seg of brief.segments || []) {
    if (seg.type === 'text') {
      const parts = seg.text.split('\n');
      parts.forEach((part, idx) => {
        if (idx > 0) lines.push([]);
        if (part.length > 0) {
          lines[lines.length - 1].push({ type: 'text', text: part });
        }
      });
    } else {
      lines[lines.length - 1].push(seg);
    }
  }

  const htmlLines = lines.map((lineSegs) => {
    if (lineSegs.length === 0) return '<div style="height:6px"></div>';
    const first = lineSegs[0];
    const isHeading = first.type === 'text' && first.text.startsWith('### ');
    const isBullet = first.type === 'text' && first.text.startsWith('- ');

    const inner = lineSegs
      .map((seg, i) => {
        if (seg.type === 'text') {
          let txt = seg.text;
          if (i === 0 && isHeading) txt = txt.slice(4);
          if (i === 0 && isBullet) txt = `• ${txt.slice(2)}`;
          return renderInlineBriefText(txt, brief.violations);
        }
        const selectedCls = state.selectedCiteId === seg.citeId ? 'is-selected' : '';
        return `<button type="button" class="vg-cite-pill ${selectedCls}" data-cite-id="${escapeHtml(seg.citeId)}" data-call-id="${escapeHtml(seg.callId)}" title="${escapeHtml(seg.jsonPath)} (${escapeHtml(seg.sha256.slice(0, 12))}...)"><span>${escapeHtml(seg.renderedValue)}</span><span class="vg-cite-call-tag">${escapeHtml(seg.callId)}</span></button>`;
      })
      .join('');

    return isHeading ? `<h4>${inner}</h4>` : `<div class="vg-brief-line">${inner}</div>`;
  });

  let violationsHtml = '';
  if (Array.isArray(brief.violations) && brief.violations.length > 0) {
    violationsHtml = `
      <div class="vg-violation-box">
        <strong>Citation Verifier Intercepted ${brief.violations.length} Violation(s):</strong>
        ${brief.violations
          .map(
            (v) =>
              `<div class="mono" style="margin-top:4px">[${escapeHtml(v.code)} @ offset ${v.offset}] ${escapeHtml(v.message)}</div>`,
          )
          .join('')}
      </div>
    `;
  }

  container.innerHTML = htmlLines.join('') + violationsHtml;

  container.querySelectorAll('.vg-cite-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      const citeId = btn.getAttribute('data-cite-id');
      selectCitation(citeId);
    });
  });
}

function selectCitation(citeId) {
  if (!state.activeBrief) return;
  const seg = (state.activeBrief.segments || []).find(
    (s) => s.type === 'citation' && s.citeId === citeId,
  );
  if (!seg) return;

  state.selectedCiteId = seg.citeId;
  state.selectedCallId = seg.callId;
  const ptrParts = seg.jsonPointer.split('/').filter(Boolean);
  state.selectedJsonKeyHint = ptrParts.length > 0 ? ptrParts[ptrParts.length - 1] : null;
  state.expandedVaultCalls.add(seg.callId);

  renderBriefSegments(state.activeBrief);
  renderCitationInspector(seg);
  renderEvidenceVault(state.activeVault, true);
}

function renderCitationInspector(seg) {
  const inspector = document.getElementById('citation-inspector');
  if (!seg) {
    inspector.innerHTML = `
      <div class="vg-inspector-empty">
        Click any <span class="inline-cite-hint">[[cite:...]]</span> pill in the left-hand brief to inspect its exact JSON Pointer, endpoint URL, latency, TTL, and SHA-256 digest.
      </div>
    `;
    return;
  }

  const upstreamHtml =
    Array.isArray(seg.derivedFrom) && seg.derivedFrom.length > 0
      ? `
        <div class="vg-kv" style="grid-column: 1 / -1">
          <div class="vg-kv-label">Derived From Upstream CoinGecko Evidence</div>
          <div class="vg-kv-val">${seg.derivedFrom
            .map(
              (d) =>
                `${escapeHtml(d.callId)} → ${escapeHtml(d.jsonPointer)} (sha256:${escapeHtml(d.sha256.slice(0, 16))}…)`,
            )
            .join('<br/>')}</div>
        </div>
      `
      : '';

  inspector.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
      <strong style="color:#ddd6fe;">Active Citation Proof: ${escapeHtml(seg.renderedValue)}</strong>
      <span class="vg-badge vg-badge-violet mono">${escapeHtml(seg.callId)}</span>
    </div>
    <div class="vg-inspector-grid">
      <div class="vg-kv">
        <div class="vg-kv-label">JSON Path &amp; RFC 6901 Pointer</div>
        <div class="vg-kv-val">${escapeHtml(seg.jsonPath)}<br/><span style="color:#94a3b8">${escapeHtml(seg.jsonPointer)}</span></div>
      </div>
      <div class="vg-kv">
        <div class="vg-kv-label">Raw Evidence Value / Latency / TTL</div>
        <div class="vg-kv-val">${escapeHtml(String(seg.rawValue))} · ${seg.latencyMs} ms · TTL ${seg.ttlSeconds}s</div>
      </div>
      <div class="vg-kv" style="grid-column: 1 / -1">
        <div class="vg-kv-label">Source Endpoint URL (${escapeHtml(seg.sourceMode)})</div>
        <div class="vg-kv-val">${escapeHtml(seg.endpointUrl)}</div>
      </div>
      <div class="vg-kv" style="grid-column: 1 / -1">
        <div class="vg-kv-label">SHA-256 Payload Digest</div>
        <div class="vg-kv-val">${escapeHtml(seg.sha256)}</div>
      </div>
      ${upstreamHtml}
    </div>
  `;
}

function renderFormattedJsonWithHighlight(payload, highlightKey) {
  const jsonLines = JSON.stringify(payload, null, 2).split('\n');
  const maxLines = 180;
  const sliced = jsonLines.slice(0, maxLines);
  const keyNeedle = highlightKey ? `"${highlightKey}"` : null;

  const html = sliced
    .map((line) => {
      const isMatch = keyNeedle !== null && line.includes(keyNeedle);
      return `<span class="vg-json-line ${isMatch ? 'is-match' : ''}">${escapeHtml(line)}</span>`;
    })
    .join('\n');

  const truncated =
    jsonLines.length > maxLines
      ? `\n<span class="vg-json-line" style="color:#94a3b8">... (${jsonLines.length - maxLines} more lines)</span>`
      : '';

  return `<pre class="vg-json-pre">${html}${truncated}</pre>`;
}

function renderEvidenceVault(calls, scrollToSelected = false) {
  const list = document.getElementById('vault-list');
  const badge = document.getElementById('vault-count-badge');
  state.activeVault = calls || [];
  badge.textContent = `${state.activeVault.length} CALLS`;

  list.innerHTML = state.activeVault
    .map((call) => {
      const isHighlighted = state.selectedCallId === call.callId;
      const isExpanded = state.expandedVaultCalls.has(call.callId) || isHighlighted;
      const modeBadgeClass =
        call.sourceMode === 'live-pro-api' || call.sourceMode === 'live-demo-api'
          ? 'vg-badge-emerald'
          : call.sourceMode === 'veriguard-derived'
            ? 'vg-badge-violet'
            : 'vg-badge-cyan';

      return `
        <div class="vg-vault-card ${isHighlighted ? 'is-highlighted' : ''}" id="vault-card-${escapeHtml(call.callId)}">
          <div class="vg-vault-head" data-toggle-call="${escapeHtml(call.callId)}">
            <div>
              <strong>${escapeHtml(call.toolName)}</strong>
              <span class="mono vg-muted" style="margin-left:6px">[${escapeHtml(call.callId)}]</span>
            </div>
            <span class="vg-badge ${modeBadgeClass} mono">${escapeHtml(call.sourceMode)}</span>
          </div>
          <div class="vg-vault-meta">
            ${escapeHtml(call.endpointPath)} · ${call.latencyMs}ms · ${call.cacheHit ? 'CACHE HIT' : 'FRESH'} (TTL ${call.ttlSeconds}s)
            <br/>SHA-256: ${escapeHtml(call.sha256)}
            ${call.fallbackReason ? `<br/><span style="color:#fbbf24">Fallback: ${escapeHtml(call.fallbackReason)}</span>` : ''}
          </div>
          ${isExpanded ? renderFormattedJsonWithHighlight(call.payload, isHighlighted ? state.selectedJsonKeyHint : null) : ''}
        </div>
      `;
    })
    .join('');

  list.querySelectorAll('[data-toggle-call]').forEach((head) => {
    head.addEventListener('click', () => {
      const cid = head.getAttribute('data-toggle-call');
      if (state.expandedVaultCalls.has(cid)) {
        state.expandedVaultCalls.delete(cid);
      } else {
        state.expandedVaultCalls.add(cid);
      }
      renderEvidenceVault(state.activeVault, false);
    });
  });

  if (scrollToSelected && state.selectedCallId) {
    const target = document.getElementById(`vault-card-${state.selectedCallId}`);
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }
}

function renderTreasuryDetails(result) {
  const container = document.getElementById('domain-details');
  const statusBadge =
    result.policyStatus === 'COMPLIANT'
      ? 'vg-badge-emerald'
      : result.policyStatus === 'WARNING'
        ? 'vg-badge-amber'
        : 'vg-badge-rose';

  const holdingsRows = result.holdings
    .map((h) => {
      const authCls =
        h.authorityFlag === 'ACTIVE_AUTHORITY_RISK'
          ? 'vg-badge-rose'
          : h.authorityFlag === 'CANONICAL_STABLECOIN'
            ? 'vg-badge-cyan'
            : 'vg-badge-emerald';
      const chgColor = h.h24ChangePct >= 0 ? '#22c55e' : '#f43f5e';
      return `
        <tr>
          <td><strong>${escapeHtml(h.symbol)}</strong><div class="vg-muted">${escapeHtml(h.name)}</div></td>
          <td class="mono">${fmtUsd(h.valueUsd)}<div class="vg-muted">${h.weightPct.toFixed(2)}%</div></td>
          <td class="mono" style="color:${chgColor}">${h.h24ChangePct >= 0 ? '+' : ''}${h.h24ChangePct.toFixed(2)}%</td>
          <td class="mono">${fmtUsdCompact(h.topPoolReserveUsd)}<div class="vg-muted">${h.reserveRatio.toFixed(2)}x pos</div></td>
          <td><span class="vg-badge ${authCls} mono">${escapeHtml(h.authorityFlag)}</span></td>
          <td>${h.volatilityAttribution.headline ? `<span style="color:#fbbf24">${escapeHtml(h.volatilityAttribution.headline)}</span>` : '<span class="vg-muted">Normal band</span>'}</td>
        </tr>
      `;
    })
    .join('');

  const rulesHtml = result.findings
    .map((f) => {
      const cls =
        f.status === 'PASS' ? 'vg-badge-emerald' : f.status === 'WARN' ? 'vg-badge-amber' : 'vg-badge-rose';
      return `
        <tr>
          <td><strong>${escapeHtml(f.label)}</strong></td>
          <td><span class="vg-badge ${cls} mono">${escapeHtml(f.status)}</span></td>
          <td class="mono">${escapeHtml(f.observed)}</td>
          <td class="mono vg-muted">${escapeHtml(f.threshold)}</td>
        </tr>
      `;
    })
    .join('');

  let squadsHtml = `
    <div class="vg-muted-box">
      Treasury policy is <strong>COMPLIANT</strong> — zero Squads v4 rebalance transaction required.
    </div>
  `;

  if (result.squadsProposal) {
    const p = result.squadsProposal;
    const sim = result.simulation;
    const simBadge = sim?.ok ? 'vg-badge-emerald' : 'vg-badge-amber';
    squadsHtml = `
      <div class="vg-wire-card">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <div>
            <strong style="color:#38bdf8;">Squads v4 VaultTransaction Proposal + VersionedTransaction</strong>
            <div class="mono vg-muted">Program ${escapeHtml(p.programId)} · Discriminator 0x${escapeHtml(p.discriminatorHex)}</div>
          </div>
          <span class="vg-badge ${simBadge} mono">
            simulateTransaction: ${sim?.ok ? 'OK' : 'STATE NOTICE'} (${escapeHtml(sim?.simulationMode || 'wire')})
          </span>
        </div>

        <div class="vg-kpi-grid">
          <div class="vg-kpi-card">
            <div class="vg-kpi-label">Multisig PDA</div>
            <div class="vg-kpi-val" style="font-size:11.5px;word-break:break-all;">${escapeHtml(p.multisigPda)}</div>
          </div>
          <div class="vg-kpi-card">
            <div class="vg-kpi-label">Wire Bytes / Keys</div>
            <div class="vg-kpi-val">${p.decodedHeader.byteLength} B · ${p.decodedHeader.accountKeysCount} keys</div>
          </div>
          <div class="vg-kpi-card">
            <div class="vg-kpi-label">Units Consumed</div>
            <div class="vg-kpi-val">${(sim?.unitsConsumed ?? 0).toLocaleString('en-US')} CU</div>
          </div>
          <div class="vg-kpi-card">
            <div class="vg-kpi-label">Blockhash Source</div>
            <div class="vg-kpi-val" style="font-size:12px;">${escapeHtml(p.blockhashSource)}</div>
          </div>
        </div>

        <div class="vg-action-row">
          <button type="button" class="vg-mini-btn" id="btn-copy-tx">Copy Base64 VersionedTransaction</button>
          <button type="button" class="vg-mini-btn" id="btn-sign-proposal">Test Wallet Sign (Phantom/Solflare)</button>
        </div>

        <div class="vg-code-block">${escapeHtml((sim?.logs || []).join('\n'))}</div>
        <div class="vg-code-block">${escapeHtml(p.outerCreateTxBase64)}</div>
      </div>
    `;
  }

  container.innerHTML = `
    <div class="vg-section-head">
      <h3>Treasury Policy Matrix</h3>
      <span class="vg-badge ${statusBadge} mono">${escapeHtml(result.policyStatus)}</span>
    </div>

    <div class="vg-kpi-grid">
      <div class="vg-kpi-card">
        <div class="vg-kpi-label">Total Treasury</div>
        <div class="vg-kpi-val">${fmtUsd(result.metrics.totalValueUsd)}</div>
      </div>
      <div class="vg-kpi-card">
        <div class="vg-kpi-label">USDC Runway</div>
        <div class="vg-kpi-val">${result.metrics.stablecoinRunwayMonths.toFixed(2)} mo</div>
      </div>
      <div class="vg-kpi-card">
        <div class="vg-kpi-label">Top Weight</div>
        <div class="vg-kpi-val">${escapeHtml(result.metrics.highestSingleTokenSymbol)} ${result.metrics.highestSingleTokenWeightPct.toFixed(1)}%</div>
      </div>
      <div class="vg-kpi-card">
        <div class="vg-kpi-label">Lowest Pool Depth</div>
        <div class="vg-kpi-val">${result.metrics.lowestPoolReserveRatio.toFixed(2)}x</div>
      </div>
    </div>

    <div class="vg-table-wrap">
      <table class="vg-table">
        <thead>
          <tr><th>Rule</th><th>Status</th><th>Observed</th><th>Threshold</th></tr>
        </thead>
        <tbody>${rulesHtml}</tbody>
      </table>
    </div>

    <div class="vg-section-head" style="margin-top:6px;">
      <h3>On-Chain Holdings &amp; Volatility Attribution</h3>
    </div>
    <div class="vg-table-wrap">
      <table class="vg-table">
        <thead>
          <tr><th>Asset</th><th>Value / Weight</th><th>24h Move</th><th>Top Pool</th><th>Authority</th><th>Catalyst Attribution</th></tr>
        </thead>
        <tbody>${holdingsRows}</tbody>
      </table>
    </div>

    <div class="vg-section-head" style="margin-top:6px;">
      <h3>Squads v4 Multisig Execution &amp; Simulation</h3>
    </div>
    ${squadsHtml}
  `;

  const copyBtn = document.getElementById('btn-copy-tx');
  if (copyBtn && result.squadsProposal) {
    copyBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(result.squadsProposal.outerCreateTxBase64);
        copyBtn.textContent = 'Copied Base64 Tx!';
        setTimeout(() => {
          copyBtn.textContent = 'Copy Base64 VersionedTransaction';
        }, 1600);
      } catch {
        copyBtn.textContent = 'Copy failed (clipboard blocked)';
      }
    });
  }

  const signBtn = document.getElementById('btn-sign-proposal');
  if (signBtn && result.squadsProposal) {
    signBtn.addEventListener('click', async () => {
      const provider = window.solana;
      if (!provider || !provider.isConnected) {
        signBtn.textContent = 'Connect Phantom/Solflare above first';
        return;
      }
      try {
        if (typeof provider.signMessage === 'function') {
          const msg = new TextEncoder().encode(
            `VeriGuard Squads v4 Proposal Approval | sha256:${result.squadsProposal.messageSha256}`,
          );
          await provider.signMessage(msg, 'utf8');
          signBtn.textContent = 'Signed Verification Receipt!';
        } else {
          signBtn.textContent = 'Wallet connected (signMessage unavailable)';
        }
      } catch (err) {
        signBtn.textContent = `Wallet declined: ${err instanceof Error ? err.message : 'cancelled'}`;
      }
    });
  }
}

function renderSwapDetails(result) {
  const container = document.getElementById('domain-details');
  const verdictCls =
    result.verdict === 'ALLOW'
      ? 'vg-badge-emerald'
      : result.verdict === 'WARN'
        ? 'vg-badge-amber'
        : 'vg-badge-rose';

  container.innerHTML = `
    <div class="vg-section-head">
      <h3>Pre-Trade Swap Guardrail Telemetry</h3>
      <span class="vg-badge ${verdictCls} mono">${escapeHtml(result.verdict)}</span>
    </div>

    <div class="vg-kpi-grid">
      <div class="vg-kpi-card">
        <div class="vg-kpi-label">Quote Deviation</div>
        <div class="vg-kpi-val">${result.metrics.quoteDeviationBps.toFixed(1)} bps</div>
      </div>
      <div class="vg-kpi-card">
        <div class="vg-kpi-label">Slippage Cost</div>
        <div class="vg-kpi-val">${fmtUsd(result.metrics.slippageCostUsd)}</div>
      </div>
      <div class="vg-kpi-card">
        <div class="vg-kpi-label">Top-10 Concentration</div>
        <div class="vg-kpi-val">${result.outputToken.top10HolderPct !== null ? `${result.outputToken.top10HolderPct.toFixed(2)}%` : 'N/A'}</div>
      </div>
      <div class="vg-kpi-card">
        <div class="vg-kpi-label">Pool Reserve Depth</div>
        <div class="vg-kpi-val">${fmtUsdCompact(result.outputToken.topPoolReserveUsd)}</div>
      </div>
    </div>

    <div class="vg-wire-card">
      <strong>Guardrail Reasons (${escapeHtml(result.verdict)})</strong>
      <ul style="margin:4px 0 0;padding-left:18px;">
        ${result.reasons.map((r) => `<li>${escapeHtml(r)}</li>`).join('')}
      </ul>
      <div class="mono vg-muted" style="margin-top:6px;">
        Authority Posture: ${escapeHtml(result.outputToken.authorityFlag)} (mint=${escapeHtml(result.outputToken.mintAuthority)}, freeze=${escapeHtml(result.outputToken.freezeAuthority)})
        · Smart-Trader Net PnL: ${fmtUsd(result.outputToken.smartTraderNetPnlUsd)}
      </div>
    </div>
  `;
}

function renderDueDiligenceDetails(result) {
  const container = document.getElementById('domain-details');
  const riskCls =
    result.riskLevel === 'LOW'
      ? 'vg-badge-emerald'
      : result.riskLevel === 'MEDIUM'
        ? 'vg-badge-amber'
        : 'vg-badge-rose';

  const poolRows = (result.token.topPools || [])
    .map(
      (p) => `
      <tr>
        <td><strong>${escapeHtml(p.name)}</strong><div class="mono vg-muted">${escapeHtml(p.address)}</div></td>
        <td class="mono">${fmtUsdCompact(p.reserveUsd)}</td>
        <td class="mono">${fmtUsdCompact(p.volume24hUsd)}</td>
      </tr>
    `,
    )
    .join('');

  container.innerHTML = `
    <div class="vg-section-head">
      <h3>Token Security &amp; Liquidity Scorecard</h3>
      <span class="vg-badge ${riskCls} mono">${escapeHtml(result.riskLevel)} RISK</span>
    </div>

    <div class="vg-kpi-grid">
      <div class="vg-kpi-card">
        <div class="vg-kpi-label">Spot Price / 24h</div>
        <div class="vg-kpi-val">$${Number(result.token.priceUsd).toFixed(4)} (${result.token.h24ChangePct >= 0 ? '+' : ''}${result.token.h24ChangePct.toFixed(2)}%)</div>
      </div>
      <div class="vg-kpi-card">
        <div class="vg-kpi-label">GeckoTerminal Score</div>
        <div class="vg-kpi-val">${result.token.gtScore !== null ? result.token.gtScore.toFixed(2) : 'N/A'}</div>
      </div>
      <div class="vg-kpi-card">
        <div class="vg-kpi-label">Top-10 Holders</div>
        <div class="vg-kpi-val">${result.token.top10HolderPct !== null ? `${result.token.top10HolderPct.toFixed(2)}%` : 'N/A'}</div>
      </div>
      <div class="vg-kpi-card">
        <div class="vg-kpi-label">Smart Trader Net PnL</div>
        <div class="vg-kpi-val">${fmtUsd(result.token.smartTraderNetPnlUsd)}</div>
      </div>
    </div>

    <div class="vg-table-wrap">
      <table class="vg-table">
        <thead><tr><th>Top Solana Pool</th><th>Reserve USD</th><th>24h Volume</th></tr></thead>
        <tbody>${poolRows || '<tr><td colspan="3" class="vg-muted">No pool metadata</td></tr>'}</tbody>
      </table>
    </div>
  `;
}

function renderCronHistory(history) {
  const list = document.getElementById('cron-list');
  const label = document.getElementById('cron-count-label');
  if (!Array.isArray(history) || history.length === 0) return;
  label.textContent = `${history.length} run(s)`;

  list.innerHTML = history
    .map(
      (run) => `
      <div class="vg-vault-card">
        <div class="vg-vault-head">
          <strong>${escapeHtml(run.triggeredBy)} · ${escapeHtml(run.executedAt)}</strong>
          <span class="vg-badge ${run.alertsTriggered > 0 ? 'vg-badge-amber' : 'vg-badge-emerald'} mono">
            ${run.alertsTriggered} ALERT(S)
          </span>
        </div>
        <div class="vg-vault-meta">
          ${run.monitoredPresets
            .map(
              (p) =>
                `${escapeHtml(p.presetId)}: <strong>${escapeHtml(p.policyStatus)}</strong> (${p.runwayMonths.toFixed(2)}mo, ${p.breachesCount} breach)`,
            )
            .join(' | ')}
        </div>
      </div>
    `,
    )
    .join('');
}

function applyVerifiedResult(brief, trace, evidenceVault, dataMode) {
  state.activeBrief = brief;
  state.selectedCiteId = null;
  state.selectedCallId = null;
  state.selectedJsonKeyHint = null;
  updateDataModeIndicator(dataMode);
  renderGateBanner(brief);
  renderTrace(trace);
  renderBriefSegments(brief);
  renderCitationInspector(null);
  renderEvidenceVault(evidenceVault, false);

  const firstCite = (brief.segments || []).find((s) => s.type === 'citation');
  if (firstCite) {
    selectCitation(firstCite.citeId);
  }
}

async function runTreasury() {
  setLoading('btn-run-treasury', true, 'Running Autonomous Audit...');
  try {
    const payload = {
      walletAddress: document.getElementById('input-wallet-address').value.trim(),
      multisigAddress: document.getElementById('input-multisig-address').value.trim() || undefined,
      policy: {
        minStablecoinRunwayMonths: Number(document.getElementById('policy-min-runway').value),
        monthlyBurnUsd: Number(document.getElementById('policy-monthly-burn').value),
        maxSingleTokenWeightPct: Number(document.getElementById('policy-max-weight').value),
        minPoolReserveRatio: Number(document.getElementById('policy-min-reserve-ratio').value),
        volatilityMoveThresholdPct: Number(document.getElementById('policy-volatility-pct').value),
        blockActiveAuthorities: document.getElementById('policy-block-authorities').checked,
      },
    };
    const res = await apiJson('/api/agent/audit-treasury', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    state.lastTreasuryResult = res;
    applyVerifiedResult(res.brief, res.trace, res.evidenceVault, res.dataMode);
    renderTreasuryDetails(res);
  } catch (err) {
    alert(`Treasury audit error: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    setLoading('btn-run-treasury', false, '');
  }
}

async function runSwap() {
  setLoading('btn-run-swap', true, 'Verifying Quote...');
  try {
    const payload = {
      inputMint: document.getElementById('swap-input-mint').value.trim(),
      outputMint: document.getElementById('swap-output-mint').value.trim(),
      inputAmount: Number(document.getElementById('swap-input-amount').value),
      quotedOutputAmount: Number(document.getElementById('swap-quoted-output').value),
      warnDeviationBps: Number(document.getElementById('swap-warn-bps').value),
      blockDeviationBps: Number(document.getElementById('swap-block-bps').value),
    };
    const res = await apiJson('/api/agent/check-swap', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    state.lastSwapResult = res;
    applyVerifiedResult(res.brief, res.trace, res.evidenceVault, res.dataMode);
    renderSwapDetails(res);
  } catch (err) {
    alert(`Swap check error: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    setLoading('btn-run-swap', false, '');
  }
}

async function runDueDiligence() {
  setLoading('btn-run-dd', true, 'Analyzing Token...');
  try {
    const mintAddress = document.getElementById('dd-mint-address').value.trim();
    const res = await apiJson('/api/agent/due-diligence', {
      method: 'POST',
      body: JSON.stringify({ mintAddress }),
    });
    state.lastDueDiligenceResult = res;
    applyVerifiedResult(res.brief, res.trace, res.evidenceVault, res.dataMode);
    renderDueDiligenceDetails(res);
  } catch (err) {
    alert(`Due diligence error: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    setLoading('btn-run-dd', false, '');
  }
}

async function runTamperTest(mode, buttonId) {
  setLoading(buttonId, true, 'Injecting Hallucination...');
  try {
    const body = { mode };
    if (mode === 'treasury') {
      body.walletAddress = document.getElementById('input-wallet-address').value.trim();
    } else if (mode === 'swap') {
      body.inputMint = document.getElementById('swap-input-mint').value.trim();
      body.outputMint = document.getElementById('swap-output-mint').value.trim();
      body.inputAmount = Number(document.getElementById('swap-input-amount').value);
      body.quotedOutputAmount = Number(document.getElementById('swap-quoted-output').value);
    } else {
      body.mintAddress = document.getElementById('dd-mint-address').value.trim();
    }

    const res = await apiJson('/api/agent/tamper-test', {
      method: 'POST',
      body: JSON.stringify(body),
    });
    state.activeBrief = res.tamperedBrief;
    renderGateBanner(res.tamperedBrief);
    renderBriefSegments(res.tamperedBrief);
    renderEvidenceVault(res.evidenceVault, false);
  } catch (err) {
    alert(`Tamper test error: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    setLoading(buttonId, false, '');
  }
}

async function triggerCronSentinel() {
  setLoading('btn-trigger-cron', true, 'Running Cron Sentinel...');
  try {
    const res = await apiJson('/api/agent/trigger-cron', { method: 'POST', body: '{}' });
    renderCronHistory(res.history);
  } catch (err) {
    alert(`Cron trigger error: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    setLoading('btn-trigger-cron', false, '');
  }
}

function switchMode(mode) {
  state.mode = mode;
  document.querySelectorAll('.vg-tab').forEach((tab) => {
    const active = tab.getAttribute('data-mode') === mode;
    tab.classList.toggle('is-active', active);
    tab.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  document.querySelectorAll('.vg-panel').forEach((panel) => {
    panel.classList.toggle('is-active', panel.id === `panel-${mode}`);
  });

  if (mode === 'treasury' && state.lastTreasuryResult) {
    applyVerifiedResult(
      state.lastTreasuryResult.brief,
      state.lastTreasuryResult.trace,
      state.lastTreasuryResult.evidenceVault,
      state.lastTreasuryResult.dataMode,
    );
    renderTreasuryDetails(state.lastTreasuryResult);
  } else if (mode === 'swap') {
    if (state.lastSwapResult) {
      applyVerifiedResult(
        state.lastSwapResult.brief,
        state.lastSwapResult.trace,
        state.lastSwapResult.evidenceVault,
        state.lastSwapResult.dataMode,
      );
      renderSwapDetails(state.lastSwapResult);
    } else {
      void runSwap();
    }
  } else if (mode === 'due-diligence') {
    if (state.lastDueDiligenceResult) {
      applyVerifiedResult(
        state.lastDueDiligenceResult.brief,
        state.lastDueDiligenceResult.trace,
        state.lastDueDiligenceResult.evidenceVault,
        state.lastDueDiligenceResult.dataMode,
      );
      renderDueDiligenceDetails(state.lastDueDiligenceResult);
    } else {
      void runDueDiligence();
    }
  }
}

function renderPresets(data) {
  state.presets = data;

  // Treasury presets
  const tWrap = document.getElementById('treasury-presets');
  tWrap.innerHTML = data.treasuryPresets
    .map(
      (p, idx) => `
      <button type="button" class="vg-preset-btn ${idx === 0 ? 'is-selected' : ''}" data-tpreset="${escapeHtml(p.id)}">
        <div class="vg-preset-title">
          <span>${escapeHtml(p.label)}</span>
        </div>
        <div class="vg-preset-sub">${escapeHtml(p.subtitle)}</div>
      </button>
    `,
    )
    .join('');

  const applyTreasuryPreset = (preset) => {
    document.getElementById('input-wallet-address').value = preset.walletAddress;
    document.getElementById('input-multisig-address').value = preset.multisigAddress;
    if (preset.policyOverrides?.monthlyBurnUsd) {
      document.getElementById('policy-monthly-burn').value = preset.policyOverrides.monthlyBurnUsd;
    }
  };
  applyTreasuryPreset(data.treasuryPresets[0]);

  tWrap.querySelectorAll('[data-tpreset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-tpreset');
      const found = data.treasuryPresets.find((x) => x.id === id);
      if (!found) return;
      tWrap.querySelectorAll('.vg-preset-btn').forEach((b) => b.classList.remove('is-selected'));
      btn.classList.add('is-selected');
      applyTreasuryPreset(found);
      void runTreasury();
    });
  });

  // Swap presets
  const sWrap = document.getElementById('swap-presets');
  sWrap.innerHTML = data.swapPresets
    .map(
      (p, idx) => `
      <button type="button" class="vg-preset-btn ${idx === 0 ? 'is-selected' : ''}" data-spreset="${escapeHtml(p.id)}">
        <div class="vg-preset-title">
          <span>${escapeHtml(p.label)}</span>
          <span class="vg-badge ${p.expectedVerdict === 'ALLOW' ? 'vg-badge-emerald' : p.expectedVerdict === 'WARN' ? 'vg-badge-amber' : 'vg-badge-rose'} mono">${escapeHtml(p.expectedVerdict)}</span>
        </div>
        <div class="vg-preset-sub">${escapeHtml(p.subtitle)}</div>
      </button>
    `,
    )
    .join('');

  const applySwapPreset = (preset) => {
    document.getElementById('swap-input-mint').value = preset.inputMint;
    document.getElementById('swap-output-mint').value = preset.outputMint;
    document.getElementById('swap-input-amount').value = preset.inputAmount;
    document.getElementById('swap-quoted-output').value = preset.quotedOutputAmount;
  };
  applySwapPreset(data.swapPresets[1]); // Highlight MEV trap by default or switch on click

  sWrap.querySelectorAll('[data-spreset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-spreset');
      const found = data.swapPresets.find((x) => x.id === id);
      if (!found) return;
      sWrap.querySelectorAll('.vg-preset-btn').forEach((b) => b.classList.remove('is-selected'));
      btn.classList.add('is-selected');
      applySwapPreset(found);
      void runSwap();
    });
  });

  // Due Diligence presets
  const dWrap = document.getElementById('dd-presets');
  dWrap.innerHTML = data.dueDiligencePresets
    .map(
      (p, idx) => `
      <button type="button" class="vg-preset-btn ${idx === 0 ? 'is-selected' : ''}" data-dpreset="${escapeHtml(p.mint)}">
        <div class="vg-preset-title"><span>${escapeHtml(p.symbol)} — ${escapeHtml(p.name)}</span></div>
        <div class="vg-preset-sub">${escapeHtml(p.note)}</div>
      </button>
    `,
    )
    .join('');
  document.getElementById('dd-mint-address').value = data.dueDiligencePresets[0].mint;

  dWrap.querySelectorAll('[data-dpreset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mint = btn.getAttribute('data-dpreset');
      dWrap.querySelectorAll('.vg-preset-btn').forEach((b) => b.classList.remove('is-selected'));
      btn.classList.add('is-selected');
      document.getElementById('dd-mint-address').value = mint;
      void runDueDiligence();
    });
  });
}

async function connectWallet() {
  const provider = window.solana || window.solflare;
  const label = document.getElementById('wallet-btn-label');
  const indicator = document.getElementById('wallet-indicator');
  if (!provider) {
    label.textContent = 'No Phantom/Solflare Extension (Paste Addr)';
    return;
  }
  try {
    const resp = await provider.connect();
    const pubkey = resp?.publicKey?.toString?.() || provider.publicKey?.toString?.();
    if (pubkey) {
      state.connectedWallet = pubkey;
      indicator.classList.add('is-connected');
      label.textContent = `${pubkey.slice(0, 4)}...${pubkey.slice(-4)}`;
      document.getElementById('input-wallet-address').value = pubkey;
      if (state.mode === 'treasury') {
        void runTreasury();
      }
    }
  } catch (err) {
    label.textContent = `Connect declined`;
  }
}

async function openLegalModal() {
  const modal = document.getElementById('legal-modal');
  const body = document.getElementById('legal-modal-body');
  modal.classList.remove('is-hidden');
  try {
    const data = await apiJson('/api/legal');
    body.innerHTML = `
      <p><strong>${escapeHtml(data.nonCustodialDisclaimer)}</strong></p>
      <p><strong>TOS §4.1.6 (No Raw Proxy):</strong> ${escapeHtml(data.compliance.tosSection4_1_6)}</p>
      <p><strong>TOS §6 (Cache TTL &lt; 24h):</strong> ${escapeHtml(data.compliance.tosSection6)}</p>
      <p><strong>TOS §7 (Independence &amp; Attribution):</strong> ${escapeHtml(data.compliance.tosSection7)}</p>
      <p><strong>Local MCP Privacy:</strong> ${escapeHtml(data.compliance.localMcpPrivacy)}</p>
      <p><strong>Non-Custodial Signing:</strong> ${escapeHtml(data.compliance.walletSigning)}</p>
    `;
  } catch (err) {
    body.textContent = `Failed to load disclosure: ${err instanceof Error ? err.message : String(err)}`;
  }
}

async function init() {
  document.querySelectorAll('.vg-tab').forEach((tab) => {
    tab.addEventListener('click', () => switchMode(tab.getAttribute('data-mode')));
  });

  document.getElementById('btn-run-treasury').addEventListener('click', () => void runTreasury());
  document.getElementById('btn-trigger-cron').addEventListener('click', () => void triggerCronSentinel());
  document
    .getElementById('btn-tamper-treasury')
    .addEventListener('click', () => void runTamperTest('treasury', 'btn-tamper-treasury'));

  document.getElementById('btn-run-swap').addEventListener('click', () => void runSwap());
  document
    .getElementById('btn-tamper-swap')
    .addEventListener('click', () => void runTamperTest('swap', 'btn-tamper-swap'));

  document.getElementById('btn-run-dd').addEventListener('click', () => void runDueDiligence());
  document
    .getElementById('btn-tamper-dd')
    .addEventListener('click', () => void runTamperTest('due-diligence', 'btn-tamper-dd'));

  document.getElementById('btn-restore-verified').addEventListener('click', () => {
    if (state.mode === 'treasury' && state.lastTreasuryResult) {
      applyVerifiedResult(
        state.lastTreasuryResult.brief,
        state.lastTreasuryResult.trace,
        state.lastTreasuryResult.evidenceVault,
        state.lastTreasuryResult.dataMode,
      );
    } else if (state.mode === 'swap' && state.lastSwapResult) {
      applyVerifiedResult(
        state.lastSwapResult.brief,
        state.lastSwapResult.trace,
        state.lastSwapResult.evidenceVault,
        state.lastSwapResult.dataMode,
      );
    } else if (state.mode === 'due-diligence' && state.lastDueDiligenceResult) {
      applyVerifiedResult(
        state.lastDueDiligenceResult.brief,
        state.lastDueDiligenceResult.trace,
        state.lastDueDiligenceResult.evidenceVault,
        state.lastDueDiligenceResult.dataMode,
      );
    }
  });

  document.getElementById('btn-connect-wallet').addEventListener('click', () => void connectWallet());
  document.getElementById('btn-open-legal').addEventListener('click', () => void openLegalModal());
  document.getElementById('btn-close-legal').addEventListener('click', () => {
    document.getElementById('legal-modal').classList.add('is-hidden');
  });
  document.getElementById('legal-modal').addEventListener('click', (e) => {
    if (e.target.id === 'legal-modal') {
      document.getElementById('legal-modal').classList.add('is-hidden');
    }
  });

  const [health, presets] = await Promise.all([apiJson('/api/health'), apiJson('/api/presets')]);
  updateDataModeIndicator(health.dataMode);
  if (Array.isArray(health.recentCronRuns) && health.recentCronRuns.length > 0) {
    renderCronHistory(health.recentCronRuns);
  }
  renderPresets(presets);
  await runTreasury();
}

void init();
