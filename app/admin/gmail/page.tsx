"use client";

import { useEffect, useMemo, useState, type CSSProperties } from 'react';

type SenderChange = {id:number;previousEmail:string;newEmail:string;changedAt:string;changedBy:string};
type GmailStatus = {
  accountHistory: SenderChange[];
  configured: boolean;
  connected: boolean;
  clientId: string;
  connectedEmail: string;
  connectedAt: string;
  updatedAt: string;
  sender: string;
  recipient: string;
  defaultRecipient: string;
  redirectUri: string;
};

function when(value: string) {
  if (!value) return '—';
  const date = new Date(value.includes('T') ? value : `${value.replace(' ', 'T')}Z`);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

export default function GmailConnectionPage() {
  const [status, setStatus] = useState<GmailStatus | null>(null);
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [recipient, setRecipient] = useState('');
  const [editingClient, setEditingClient] = useState(false);
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');

  const queryMessage = useMemo(() => {
    if (typeof window === 'undefined') return '';
    const params = new URLSearchParams(window.location.search);
    const connected = params.get('connected');
    const error = params.get('error');
    if (connected) return `Connected ${connected}. Breakdown email can now send through Gmail.`;
    return error || '';
  }, []);

  async function load() {
    const response = await fetch('/api/admin/gmail', { cache: 'no-store' });
    const result = await response.json() as GmailStatus & { error?: string };
    if (response.status === 401) { window.location.assign('/login?returnTo=/admin/gmail'); return; }
    if (!response.ok) throw new Error(result.error || 'Gmail connection status could not be loaded.');
    setStatus(result);
    setClientId(current => current || result.clientId || '');
    setRecipient(result.recipient || result.defaultRecipient || 'breakdown@norloworld.com');
  }

  useEffect(() => {
    setMessage(queryMessage);
    void load().catch(error => setMessage(error instanceof Error ? error.message : 'Gmail connection status could not be loaded.'));
  }, [queryMessage]);

  async function post(body: Record<string, unknown>) {
    const response = await fetch('/api/admin/gmail', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const result = await response.json() as { ok?: boolean; message?: string; error?: string; status?: GmailStatus };
    if (!response.ok || !result.ok) throw new Error(result.error || 'Gmail action failed.');
    if (result.status) {
      setStatus(result.status);
      setRecipient(result.status.recipient || result.status.defaultRecipient || 'breakdown@norloworld.com');
    } else await load();
    return result;
  }

  async function saveClient() {
    if (!clientId.trim() || !clientSecret.trim()) {
      setMessage('Enter the Google OAuth Client ID and Client Secret first.');
      return;
    }
    if (status?.connected && !window.confirm('Replacing the Google OAuth client with different credentials will disconnect the current Gmail sender until Google authorizes it again. To change only the sending Google account, use Change Google account instead. Continue?')) return;
    setBusy('save'); setMessage('');
    try {
      const result = await post({ action: 'save-client', clientId, clientSecret });
      setClientSecret('');
      setEditingClient(false);
      setMessage(result.message || 'Google OAuth client saved.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Google OAuth client could not be saved.');
    } finally { setBusy(''); }
  }

  async function saveRecipient(value = recipient) {
    const next = value.trim();
    if (!next) { setMessage('Enter the email address that should receive breakdown emails.'); return; }
    setBusy('recipient'); setMessage('');
    try {
      const result = await post({ action: 'save-recipient', recipient: next });
      setMessage(result.message || 'Breakdown email recipient saved.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Breakdown email recipient could not be saved.');
    } finally { setBusy(''); }
  }

  async function connectGmail() {
    if (status?.connected && !window.confirm('Choose a different Northern Google account? Your current Gmail connection will stay active unless Google authorizes the replacement successfully. The new account will send breakdown emails and technician shift summaries.')) return;
    setBusy('connect'); setMessage('');
    try {
      const response = await fetch('/api/admin/gmail/authorize', { method: 'POST' });
      const result = await response.json() as { ok?: boolean; authorizationUrl?: string; error?: string };
      if (!response.ok || !result.authorizationUrl) throw new Error(result.error || 'Gmail authorization could not be started.');
      window.location.assign(result.authorizationUrl);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Gmail authorization could not be started.');
      setBusy('');
    }
  }

  async function action(kind: 'test' | 'disconnect' | 'clear-client') {
    if (kind !== 'test' && !window.confirm(kind === 'disconnect' ? 'Disconnect Gmail from breakdown alerts?' : 'Remove the Google OAuth client and Gmail connection?')) return;
    setBusy(kind); setMessage('');
    try {
      const result = await post({ action: kind });
      setMessage(result.message || 'Done.');
      if (kind === 'clear-client') { setClientId(''); setClientSecret(''); setEditingClient(false); }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Gmail action failed.');
    } finally { setBusy(''); }
  }

  const connected = Boolean(status?.connected);
  const showClientForm = !status?.configured || editingClient;
  const defaultRecipient = status?.defaultRecipient || 'breakdown@norloworld.com';
  const testingRecipient = recipient.trim().toLowerCase() !== defaultRecipient.toLowerCase();

  return <section style={{ background: '#f4f6f4', padding: '0 clamp(16px,4vw,46px) 20px', color: '#1b2421' }}>
    <div style={{ ...card, borderColor: connected ? '#b9d9c3' : '#e5b765', background: connected ? '#f4fbf6' : '#fff9ed' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 15, alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <div>
          <div style={{ fontSize: 11, fontWeight: 950, letterSpacing: '.12em', color: connected ? '#25713c' : '#9a6508' }}>DIAGNOSTICS · BREAKDOWN EMAIL</div>
          <h2 style={{ margin: '6px 0 0', fontSize: 23, color: '#102238' }}>{connected ? 'Google sender connected' : 'Connect a Northern Google account'}</h2>
          <p style={copy}>{connected ? 'Breakdowns, provider/ETA updates and technician shift summaries use the Google account shown below.' : 'Connect a verified Northern Google Workspace account to send breakdown and shop email.'}</p>
        </div>
        {connected && <button type="button" disabled={Boolean(busy)} onClick={() => void action('test')} style={primaryButton}>{busy === 'test' ? 'Sending…' : 'Send test email'}</button>}
      </div>

      {message && <div style={notice}>{message}</div>}

      <div style={{ marginTop: 16, display: 'grid', gridTemplateColumns: 'minmax(250px,.8fr) minmax(420px,1.4fr)', gap: 14, alignItems: 'start' }}>
        <div style={infoCard}>
          <strong style={{ fontSize: 15 }}>Breakdown email path</strong>
          <div style={detail}><span>From</span><strong>{status?.sender || 'Jtomaski@norloworld.com'}</strong></div>
          <div style={detail}><span>To</span><strong>{status?.recipient || defaultRecipient}</strong></div>
          <div style={detail}><span>Status</span><strong>{connected ? 'Connected' : status?.configured ? 'OAuth client ready' : 'Needs Google OAuth client'}</strong></div>
          {testingRecipient && <div style={testBadge}>TEST RECIPIENT ACTIVE</div>}
          {connected && <><div style={detail}><span>Google account</span><strong>{status?.connectedEmail}</strong></div><div style={detail}><span>Connected</span><strong>{when(status?.connectedAt || '')}</strong></div></>}
          {Boolean(status?.accountHistory?.length) && <details style={{borderTop:'1px solid #e2ebe5',paddingTop:10}}>
            <summary style={{cursor:'pointer',fontSize:12,fontWeight:800,color:'#496153'}}>Google account change history</summary>
            <div style={{display:'grid',gap:8,marginTop:10}}>
              {status?.accountHistory?.map(entry=><div key={entry.id} style={{fontSize:11,borderBottom:'1px solid #edf2ee',paddingBottom:8}}>
                <strong>{entry.previousEmail||'First connection'} → {entry.newEmail}</strong>
                <div style={{color:'#64766e',marginTop:4}}>{entry.changedBy} · {when(entry.changedAt)}</div>
              </div>)}
            </div>
          </details>}
        </div>

        <div style={formCard}>
          <div>
            <strong style={{ fontSize: 16 }}>Breakdown recipient</strong>
            <p style={smallCopy}>Change this for testing without touching the Gmail connection. New breakdown emails and the test-email button use the saved address immediately.</p>
          </div>
          <label style={label}>Send breakdown emails to<input style={input} type="email" value={recipient} onChange={event => setRecipient(event.target.value)} autoComplete="off" placeholder="name@norloworld.com" /></label>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" disabled={Boolean(busy)} onClick={() => void saveRecipient()} style={primaryButton}>{busy === 'recipient' ? 'Saving…' : 'Save Email Recipient'}</button>
            {testingRecipient && <button type="button" disabled={Boolean(busy)} onClick={() => { setRecipient(defaultRecipient); void saveRecipient(defaultRecipient); }}>Restore {defaultRecipient}</button>}
          </div>
          <div style={recipientNote}>Changing this changes the actual breakdown destination. Twilio texting and the Text Schedule are separate and are not affected.</div>
        </div>
      </div>

      <div style={{ marginTop: 14, display: 'grid', gridTemplateColumns: 'minmax(250px,.8fr) minmax(420px,1.4fr)', gap: 14, alignItems: 'start' }}>
        <div style={infoCard}>
          <strong style={{ fontSize: 15 }}>Google sender setup</strong>
          <div style={detail}><span>Sender</span><strong>{status?.sender || 'Jtomaski@norloworld.com'}</strong></div>
          <div style={detail}><span>OAuth</span><strong>{status?.configured ? 'Configured' : 'Not configured'}</strong></div>
          <p style={smallCopy}>The sending mailbox can be changed without replacing the OAuth client or the breakdown recipient. It also sends technician shift summary emails.</p>
          <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
            {status?.configured&&<button type="button" disabled={Boolean(busy)} style={primaryButton} onClick={()=>void connectGmail()}>{busy==='connect'?'Opening Google…':connected?'Change Google account':'Connect Google account'}</button>}
          </div>
          {connected&&<p style={{...smallCopy,margin:'2px 0 0'}}>Google will let you choose another Northern account (@norloworld.com). Your existing connection stays active until the new account is authorized successfully. Send a test email afterward.</p>}
        </div>

        <div style={formCard}>
          {!status?.configured && <>
            <div><strong style={{ fontSize: 16 }}>One Google setup step</strong><p style={smallCopy}>Google requires an OAuth Web Application before the dashboard can ask for permission to send as your mailbox. Enable Gmail API, use only the Gmail send permission, and register the callback below.</p></div>
            <a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noreferrer" style={linkButton}>Open Google Cloud credentials</a>
          </>}

          <div>
            <label style={label}>Authorized redirect URI</label>
            <div style={{ display: 'flex', gap: 7, alignItems: 'center' }}>
              <code style={codeBox}>{status?.redirectUri || 'https://norlow-repair-dashboard.norlo-repair-system.workers.dev/api/admin/gmail/callback'}</code>
              <button type="button" onClick={() => void navigator.clipboard?.writeText(status?.redirectUri || '')}>Copy</button>
            </div>
          </div>

          {showClientForm ? <>
            <label style={label}>Google OAuth Client ID<input style={input} value={clientId} onChange={event => setClientId(event.target.value)} autoComplete="off" placeholder="...apps.googleusercontent.com" /></label>
            <label style={label}>Google OAuth Client Secret<input style={input} type="password" value={clientSecret} onChange={event => setClientSecret(event.target.value)} autoComplete="new-password" placeholder="Paste once; it is encrypted before D1 storage" /></label>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" disabled={Boolean(busy)} onClick={() => void saveClient()} style={primaryButton}>{busy === 'save' ? 'Saving…' : 'Save Google OAuth client'}</button>
              {status?.configured && <button type="button" disabled={Boolean(busy)} onClick={() => { setEditingClient(false); setClientSecret(''); }}>Cancel</button>}
            </div>
          </> : <>
            <div style={{ padding: 12, border: '1px solid #d6e0e7', borderRadius: 9, background: '#f9fbfc' }}><strong>OAuth client saved</strong><div style={{ marginTop: 4, fontSize: 12, color: '#60717f', overflowWrap: 'anywhere' }}>{status?.clientId}</div></div>
            <details style={{borderTop:'1px solid #e1e8e3',paddingTop:10}}>
              <summary style={{cursor:'pointer',fontWeight:850,fontSize:12,color:'#50665d'}}>Advanced Google connection options</summary>
              <p style={smallCopy}>These options can interrupt breakdown and shift emails. Use Change Google account above for a normal sender change. Replacing OAuth credentials is only for Google Cloud client changes.</p>
              <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
                <button type="button" disabled={Boolean(busy)} onClick={() => setEditingClient(true)}>Replace OAuth client</button>
                {connected && <button type="button" disabled={Boolean(busy)} onClick={() => void action('disconnect')}>Disconnect Gmail</button>}
                <button type="button" disabled={Boolean(busy)} onClick={() => void action('clear-client')} style={dangerButton}>Remove OAuth setup</button>
              </div>
            </details>
          </>}
        </div>
      </div>
    </div>
  </section>;
}

const card: CSSProperties = { border: '2px solid', borderRadius: 14, padding: 18, boxShadow: '0 3px 14px rgba(15,32,48,.05)' };
const copy: CSSProperties = { margin: '7px 0 0', color: '#586979', lineHeight: 1.55, fontSize: 14 };
const smallCopy: CSSProperties = { margin: '7px 0 12px', color: '#68746f', lineHeight: 1.5, fontSize: 12 };
const infoCard: CSSProperties = { padding: 14, border: '1px solid #d7ded9', borderRadius: 10, background: 'white', display: 'grid', gap: 10 };
const formCard: CSSProperties = { padding: 14, border: '1px solid #d7ded9', borderRadius: 10, background: 'white', display: 'grid', gap: 11 };
const label: CSSProperties = { display: 'grid', gap: 5, color: '#485b6b', fontSize: 11, fontWeight: 900 };
const input: CSSProperties = { minHeight: 42, padding: '0 10px', border: '1px solid #c9d4cf', borderRadius: 8, background: 'white', color: '#1b2421', fontSize: 16 };
const notice: CSSProperties = { marginTop: 12, padding: '10px 11px', border: '1px solid #d8c17b', borderRadius: 8, background: '#fffdf2', fontSize: 13 };
const linkButton: CSSProperties = { display: 'inline-flex', width: 'fit-content', alignItems: 'center', minHeight: 36, padding: '0 10px', border: '1px solid #ccd5dd', borderRadius: 8, color: '#17324a', textDecoration: 'none', fontWeight: 850, fontSize: 12 };
const primaryButton: CSSProperties = { border: 0, borderRadius: 7, padding: '8px 11px', minHeight: 42, background: '#173f37', color: 'white', fontWeight: 900 };
const dangerButton: CSSProperties = { border: '1px solid #d8a19d', borderRadius: 7, padding: '8px 11px', background: '#fff5f4', color: '#9b2c25', fontWeight: 850 };
const codeBox: CSSProperties = { display: 'block', flex: 1, padding: '9px 10px', border: '1px solid #dce3e8', borderRadius: 8, background: '#f7f9fa', fontSize: 11, overflowWrap: 'anywhere' };
const detail: CSSProperties = { display: 'grid', gridTemplateColumns: '90px 1fr', gap: 8, fontSize: 12, alignItems: 'baseline' };
const testBadge: CSSProperties = { width: 'fit-content', padding: '5px 8px', borderRadius: 999, background: '#fff2c7', border: '1px solid #e4c76d', color: '#7b5900', fontSize: 11, fontWeight: 950, letterSpacing: '.05em' };
const recipientNote: CSSProperties = { padding: '9px 10px', borderRadius: 8, background: '#f7f9fa', border: '1px solid #dce3e8', color: '#586979', fontSize: 12, lineHeight: 1.45 };
