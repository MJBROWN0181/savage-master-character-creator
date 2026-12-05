import React,{useEffect,useMemo,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {ConvexReactClient,useConvex,useConvexAuth} from 'convex/react';
import {ConvexAuthProvider} from '@convex-dev/auth/react';
import {makeFunctionReference as ref} from 'convex/server';
import {CharacterAccount} from './account.jsx';
import {ConnectedPlaySheet} from './play-sheet.jsx';
import {createPlaySession,createPlayerTableStore} from './play-live-state.mjs';
import {playLoadMessage,playSheetView,sourcesFromCatalog} from './play-sheet-model.mjs';

function catalog() {
  const swade = globalThis.SWADE;
  const settings = globalThis.SETTINGS;
  return {swade, settings};
}

function PlayPage() {
  const campaignId = new URLSearchParams(location.search).get('campaign') || '';
  const {isAuthenticated, isLoading} = useConvexAuth();
  const client = useConvex();
  const [record, setRecord] = useState(null);
  const [problem, setProblem] = useState('');
  const [opening, setOpening] = useState(false);
  useEffect(() => {
    if (isLoading) return undefined;
    if (!isAuthenticated) { setRecord(null); setProblem(''); setOpening(false); return undefined; }
    if (!campaignId) { setRecord(null); setProblem('Open your play sheet from a Savage Worlds campaign. On the gaming table, choose Open play sheet.'); setOpening(false); return undefined; }
    let cancelled = false;
    setOpening(true);
    setProblem('');
    client.query(ref('characters:loadForEdit'), {campaignId, expectedSystem:'savageWorlds'})
      .then(row => { if (!cancelled) { setRecord(row); setOpening(false); } })
      .catch(error => { if (!cancelled) { setRecord(null); setProblem(playLoadMessage(error)); setOpening(false); } });
    return () => { cancelled = true; };
  }, [isAuthenticated, isLoading, campaignId, client]);
  const session = useMemo(() => record ? createPlaySession(createPlayerTableStore(client, {campaignId, characterId:record.id})) : null, [campaignId, record, client]);
  const {swade, settings} = catalog();
  let sheet = null;
  let sheetError = '';
  if (record) {
    try {
      sheet = {
        ...playSheetView(record.snapshot, sourcesFromCatalog(swade, settings, record.snapshot?.character?.setting)),
        backHref: '/campaigns?campaign=' + encodeURIComponent(campaignId) + '&view=table',
      };
    } catch {
      sheetError = 'This character could not be shown on the play sheet.';
    }
  }
  return <>
    <details className="builder-account" open={!isAuthenticated}><summary>My account</summary><CharacterAccount accountOnly/></details>
    {isLoading ? <main className="play-sheet"><p role="status">Checking your account.</p></main> : null}
    {!isLoading && !isAuthenticated ? <main className="play-sheet"><h1>Play sheet</h1><p role="status">Sign in to open your play sheet.</p></main> : null}
    {opening ? <main className="play-sheet"><p role="status">Opening your character.</p></main> : null}
    {problem || sheetError ? <main className="play-sheet"><h1>Play sheet</h1><p role="status">{problem || sheetError}</p>{campaignId ? <a href={'/campaigns?campaign=' + encodeURIComponent(campaignId) + '&view=table'}>Back to campaign</a> : <a href="/campaigns">Back to campaigns</a>}</main> : null}
    {sheet && session ? <ConnectedPlaySheet sheet={sheet} session={session}/> : null}
  </>;
}

const root = document.getElementById('playRoot');
const url = import.meta.env.VITE_CONVEX_URL;
if (root) {
  createRoot(root).render(url
    ? <ConvexAuthProvider client={new ConvexReactClient(url)}><PlayPage/></ConvexAuthProvider>
    : <main className="play-sheet"><h1>Play sheet</h1><p>Play sheets need an account connection. You can still <a href="/campaigns">open your campaigns</a>.</p></main>);
}
