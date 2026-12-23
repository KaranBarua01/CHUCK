import {serveCoeDashboard} from './features/coe/dashboardRead.js';
import {LYNX_CLEANER_PREFIX,serveLynxCleaner} from './features/coe/cleaner/lynxSource.js';
import {LYNX_CONTACTS_PREFIX,serveLynxContacts} from './features/coe/contacts/lynxContacts.js';
import {LYNX_DATA_PREFIX,serveLynxData} from './features/coe/lynxData.js';
import {LYNX_SHEETS_PREFIX,serveLynxSheets} from './features/coe/sheets/lynxSheets.js';
import {LYNX_CONTACT_LISTS_PREFIX,serveLynxContactLists} from './features/coe/sheets/lynxContactLists.js';
import { handleCleanerDatabaseQueue, queueCleanerDatabaseImport } from './data/db/cleaner/d1Pipeline.js';
import { loadEligibilitySnapshot } from './features/coe/data/eligibility.js';
import { previewDbUpsert, dispatchAuthorizedCoeDataAction } from './data/db/cleaner/coeDataQueue.js';
import { previewOutreachUpdate } from './data/db/cleaner/outreachStore.js';
import { previewBridgeToMaster } from './features/coe/bridge-to-master/engine.js';
import { BRIDGE_MASTER_DAILY_CRON,scheduleBridgeMasterDaily } from './features/coe/bridge-to-master/daily.js';
import { downloadSlackFile } from './integrations/slack/client.js';
import {archiveClientVerification,attachVerificationToThread,recordVerificationSent} from './features/coe/clientVerification.js';
import { readCleanedCallData } from './features/coe/cleaner/workbook.js';
import { readOutreachRows } from './features/coe/outreachUpdate.js';
import { detectOutreachMapping } from './features/coe/outreach/mapping.js';
import { queueCleanerTransform } from './features/coe/cleaner/remoteTransform.js';
import { readReusableData, buildReuseOutput } from './features/coe/reuse/workbook.js';
import { applyCleanerRemovalGate } from './features/coe/cleaner/removalGate.js';
import { sendFile } from './actions/slack/sendFile.js';
import { collectBremerEvidence, removeBremerArchive, inspectBremerArchive, previewBremerPilot, diagnoseBremerPilotFingerprint } from './features/intelligence/evidenceArchive.js';
import { saveCirclebackThread, removeCirclebackMeeting, backfillState, checkpointBackfill, pruneOldMeetings, inspectCirclebackStorage, confirmationState, recordConfirmation } from './features/intelligence/store.js';
import {processArchivedBremerIntelligence,checkIntelligenceProcessor} from './features/intelligence/processedIntelligence.js';
import {startConnectedJob,advanceConnectedJob,connectedJobStatus,readConnectedIntelligence} from './features/intelligence/connectedIntelligence.js';
import {startStrategyJob,advanceStrategyJob,strategyJobStatus,readStrategyMemory,strategyHistory,readReviewLedger,recordReviewDecision} from './features/intelligence/strategyMemory.js';
import {serveLynxBremerRead} from './features/intelligence/lynxRead.js';
import {servePrivateQboAudit} from './features/management/qboAudit.js';
import {servePrivateInsights} from './features/management/qboInsights.js';
import {serveChampionshipIdentityContext} from './features/championship/identityGateway.js';
import {serveChampionshipLedgerHealth} from './features/championship/scoringGateway.js';
import {serveChampionshipSeasonHealth} from './features/championship/seasonGateway.js';
import {serveChampionshipTargetHealth} from './features/championship/targetGateway.js';
import {serveChampionshipDashboard} from './features/championship/dashboardGateway.js';
import {serveChampionshipPerformance} from './features/championship/performanceGateway.js';
import {serveClient360} from './features/championship/client360Gateway.js';
import {serveOpsControlRead,serveOpsControlWrite} from './features/championship/opsGateway.js';
import {serveRaceControlRead,serveRaceControlAction} from './features/championship/challengeGateway.js';
import {servePublicLeaderboard} from './features/management/publicLeaderboard.js';
import {handleSagiRead} from './features/sagi/gateway.js';
import {SAGI_SYNC_CRONS,runScheduledSagi} from './features/sagi/hourlySync.js';
import {SAGI_FAST_BACKFILL_CRON,runFastSagiBackfill} from './features/sagi/fastBackfill.js';
import {runSagiFieldsBackfill} from './features/sagi/fieldBackfill.js';
import {stampSagiCallIdentity} from './features/sagi/identityStamp.js';

async function stampSagiIdentity(env){
  try{
    const r=await stampSagiCallIdentity(env);
    if(r.status!=='disabled')console.log('SAGI_IDENTITY_STAMP',JSON.stringify(r));
  }catch(e){
    console.warn('SAGI_IDENTITY_STAMP_ERROR='+(/^SAGI_[A-Z0-9_]+$/.test(e?.message||'')?e.message:'UNKNOWN'));
  }
}

export default {
  async fetch(request, env) {
    try {
      const url = new URL(request.url);
      if (request.method === 'GET' && url.pathname === '/') {
        return json({ ok: true, service: 'chuck-data-engine', version: '3.9.99.8-two-worker' });
      }
      // SAGI pilot: internal service-binding read only, no direct Worker public hostname.
      if(url.pathname.startsWith('/v1/sagi/'))
        return handleSagiRead(request,env);
      // Public aggregate-only QBO leaderboard; no private D1 row details.
      if(url.pathname === '/v1/public/qbo-leaderboard')
        return servePublicLeaderboard(request,env);
      // CHUCK-owned, read-only D1 aggregate audit. Token + flag required.
      if(url.pathname === '/v1/private/coe/dashboard')
        return serveCoeDashboard(request,env);
      // LYNX Cleaner file source: service binding, internal token and live COE session.
      if(url.pathname.startsWith(LYNX_CLEANER_PREFIX))
        return serveLynxCleaner(request,env);
      // LYNX contact fill: Seamless only for companies without contacts; stops without the key.
      if(url.pathname.startsWith(LYNX_CONTACTS_PREFIX))
        return serveLynxContacts(request,env);
      // LYNX COE data actions: Bridge to Master and Outreach (COE ATL/TL), Reuse (COE).
      if(url.pathname.startsWith(LYNX_DATA_PREFIX))
        return serveLynxData(request,env);
      // LYNX saved company sheets (private R2, COE team + COE ATL/TL + Super Admins).
      if(url.pathname.startsWith(LYNX_CONTACT_LISTS_PREFIX))
        return serveLynxContactLists(request,env);
      if(url.pathname.startsWith(LYNX_SHEETS_PREFIX))
        return serveLynxSheets(request,env);
      if(url.pathname === '/v1/private/qbo-insights')
        return servePrivateInsights(request,env);
      if(url.pathname === '/v1/private/championship/identity')
        return serveChampionshipIdentityContext(request,env);
      if(url.pathname === '/v1/private/championship/ledger-health')
        return serveChampionshipLedgerHealth(request,env);
      if(url.pathname === '/v1/private/championship/season-health')
        return serveChampionshipSeasonHealth(request,env);
      if(url.pathname === '/v1/private/championship/target-health')
        return serveChampionshipTargetHealth(request,env);
      if(url.pathname === '/v1/private/championship/dashboard')
        return serveChampionshipDashboard(request,env);
      if(url.pathname === '/v1/private/championship/performance')
        return serveChampionshipPerformance(request,env);
      if(url.pathname === '/v1/private/championship/client360')
        return serveClient360(request,env);
      if(url.pathname === '/v1/private/championship/operations')
        return serveOpsControlRead(request,env);
      if(url.pathname === '/v1/private/championship/operations/action')
        return serveOpsControlWrite(request,env);
      if(url.pathname === '/v1/private/championship/race-control')
        return serveRaceControlRead(request,env);
      if(url.pathname === '/v1/private/championship/race-control/action')
        return serveRaceControlAction(request,env);
      if(url.pathname === '/v1/private/qbo/audit')
        return servePrivateQboAudit(request,env);
      // LYNX_MI_01: separate read-only service-binding capability.
      // No admin/ingestion permissions. Its token never reaches the browser.
      if(url.pathname.startsWith('/v1/lynx/bremer/'))
        return serveLynxBremerRead(request,env);
      // Private service-binding route family. Unavailable until both feature
      // flags and an internal bridge secret are configured on BOTH Workers.
      if (url.pathname.startsWith('/v1/intelligence/circleback/')) {
        if (request.method !== 'POST') return json({ok:false,error:'Method not allowed.'},405);
        const expected=String(env.CHUCK_INTEL_BRIDGE_TOKEN || '');
        const provided=String(request.headers.get('x-chuck-intel-secret') || '');
        if (expected.length < 32 || provided !== expected) return json({ok:false,error:'Unauthorized.'},403);
        // Read-only schema/retention probe is available while collection is OFF.
        // All other intelligence routes continue to fail closed until activation.
        if (url.pathname === '/v1/intelligence/circleback/check-storage') {
          const result=await inspectCirclebackStorage(env);
          return json(result,result.ok?200:424);
        }
        if (url.pathname === '/v1/intelligence/circleback/check-archive') {
          const result=await inspectBremerArchive(env);
          return json(result,result.ok?200:424);
        }
        // Readiness only; never reads or returns source content.
        if (url.pathname === '/v1/intelligence/circleback/check-processor') {
          const result=checkIntelligenceProcessor(env);
          return json(result,result.ok?200:424);
        }
        // CI-403: bridge-authenticated graph pilot. Only explicit hash-pinned
        // archived Bremer sources. Read-only retrieval remains available after
        // activation, while start/advance require global ingestion disabled.
        if ([
          '/v1/intelligence/circleback/connected-start',
          '/v1/intelligence/circleback/connected-advance',
          '/v1/intelligence/circleback/connected-status',
          '/v1/intelligence/circleback/connected-read'
        ].includes(url.pathname)) {
          const input=await readJson(request);
          if(url.pathname.endsWith('connected-start')||
             url.pathname.endsWith('connected-advance')){
            if(String(env.CHUCK_INTEL_ENABLED||'').toLowerCase()==='true'||
               String(env.CHUCK_CB_EVIDENCE_ENABLED||'').toLowerCase()==='true')
              return json({ok:false,error:'Graph pilot requires global ingestion disabled.'},409);
          }
          const result=url.pathname.endsWith('connected-start')
            ?await startConnectedJob(env,input)
            :url.pathname.endsWith('connected-advance')
            ?await advanceConnectedJob(env,input)
            :url.pathname.endsWith('connected-status')
            ?await connectedJobStatus(env,input)
            :await readConnectedIntelligence(env,input);
          return json(result);
        }
        // SI-503: manual-only, bridge-authenticated strategic memory routes.
        // No strategy data is exposed by public HTTP access. The dedicated
        // enabled flag defaults OFF, independent of the old collection flags.
        const strategyRoutes={
          '/v1/intelligence/circleback/strategy-start':startStrategyJob,
          '/v1/intelligence/circleback/strategy-advance':advanceStrategyJob,
          '/v1/intelligence/circleback/strategy-status':strategyJobStatus,
          '/v1/intelligence/circleback/strategy-read':readStrategyMemory,
          '/v1/intelligence/circleback/strategy-history':strategyHistory,
          '/v1/intelligence/circleback/strategy-review-read':readReviewLedger,
          '/v1/intelligence/circleback/strategy-review-record':recordReviewDecision
        };
        if(Object.prototype.hasOwnProperty.call(strategyRoutes,url.pathname)){
          if(String(env.CHUCK_STRATEGY_PILOT_ENABLED||'').toLowerCase()!=='true')
            return json({ok:false,error:'Strategic pilot disabled.'},503);
          if(['/v1/intelligence/circleback/strategy-start',
              '/v1/intelligence/circleback/strategy-advance',
              '/v1/intelligence/circleback/strategy-review-record'].includes(url.pathname) &&
             ['CHUCK_INTEL_ENABLED','CHUCK_CB_EVIDENCE_ENABLED',
              'CHUCK_INTEL_PROCESS_ENABLED'].some(flag=>
               String(env[flag]||'').toLowerCase()==='true'))
            return json({ok:false,error:'Manual strategic pilot requires ingestion OFF.'},409);
          const input=await readJson(request);
          return json(await strategyRoutes[url.pathname](env,input));
        }
        // Single archived Bremer meeting; globally OFF and hash-pinned
        // to the source the operator explicitly approved via pilot preview.
        if (url.pathname === '/v1/intelligence/circleback/pilot-process') {
          if (String(env.CHUCK_INTEL_ENABLED||'').toLowerCase()==='true' ||
              String(env.CHUCK_CB_EVIDENCE_ENABLED||'').toLowerCase()==='true')
            return json({ok:false,error:'Pilot requires global ingestion disabled.'},409);
          const input=await readJson(request);
          if(!/^[a-f0-9]{64}$/.test(String(input.expectedHash||'')))
            return json({ok:false,error:'A preview sourceHash is required.'},400);
          const result=await processArchivedBremerIntelligence(env,input);
          return json(result);
        }
        // Explicit, isolated, bridge-authenticated single-thread pilot.
        // The public Automation operator route is its only intended caller.
        // Unlike automatic collection, the pilot MUST have both flags OFF.
        if (url.pathname === '/v1/intelligence/circleback/pilot-preview' ||
            url.pathname === '/v1/intelligence/circleback/pilot-diagnose' ||
            url.pathname === '/v1/intelligence/circleback/pilot-collect') {
          if (String(env.CHUCK_INTEL_ENABLED||'').toLowerCase()==='true' ||
              String(env.CHUCK_CB_EVIDENCE_ENABLED||'').toLowerCase()==='true')
            return json({ok:false,error:'Pilot requires global ingestion disabled.'},409);
          const input=await readJson(request);
          const result=url.pathname.endsWith('pilot-preview')
            ? await previewBremerPilot(env,input)
            : url.pathname.endsWith('pilot-diagnose')
            ? await diagnoseBremerPilotFingerprint(env,input)
            : await collectBremerEvidence(env,{...input,runType:'pilot',jobId:'pilot:'+String(input.rootTs||'')},{manualPilot:true});
          return json(result);
        }
        if (url.pathname === '/v1/intelligence/circleback/evidence-collect' ||
            url.pathname === '/v1/intelligence/circleback/evidence-remove') {
          if (String(env.CHUCK_CB_EVIDENCE_ENABLED||'') !== 'true')
            return json({ok:false,error:'Evidence archive disabled.'},503);
          const input=await readJson(request);
          const result=url.pathname.endsWith('evidence-remove')
            ? await removeBremerArchive(env,input)
            : await collectBremerEvidence(env,input);
          // Only after explicitly enabling BOTH collection flags AND the
          // independent processing flag. Archive commit happens first.
          // On failure, source archive remains, and the existing queue can
          // retry the unchanged archive safely.
          if(url.pathname.endsWith('evidence-collect') &&
              ['created','updated','unchanged'].includes(result.status) &&
              String(env.CHUCK_INTEL_PROCESS_ENABLED||'').toLowerCase()==='true') {
            const processed=await processArchivedBremerIntelligence(env,input);
            return json({...result,intelligence:{
              status:processed.status,rulesetVersion:processed.rulesetVersion,
              processedKey:processed.processedKey}});
          }
          return json(result);
        }
        if (String(env.CHUCK_INTEL_ENABLED || '').toLowerCase() !== 'true') return json({ok:false,error:'Intelligence ingestion disabled.'},503);
        const retentionDays=Number(env.CHUCK_INTEL_RETENTION_DAYS || 0);
        if (!Number.isInteger(retentionDays) || retentionDays < 30 || retentionDays > 3650) return json({ok:false,error:'Retention policy not configured.'},503);
        const input=await readJson(request);
        let result;
        if (url.pathname === '/v1/intelligence/circleback/ingest') result=await saveCirclebackThread(env,input);
        else if (url.pathname === '/v1/intelligence/circleback/remove') result=await removeCirclebackMeeting(env,input);
        else if (url.pathname === '/v1/intelligence/circleback/backfill-state') result=await backfillState(env,input);
        else if (url.pathname === '/v1/intelligence/circleback/checkpoint') result=await checkpointBackfill(env,input);
        else if (url.pathname === '/v1/intelligence/circleback/confirmation-state') result=await confirmationState(env,input);
        else if (url.pathname === '/v1/intelligence/circleback/confirmation-record') result=await recordConfirmation(env,input);
        else if (url.pathname === '/v1/intelligence/circleback/prune') result=await pruneOldMeetings(env,{retentionDays});
        else return json({ok:false,error:'Not found.'},404);
        return json(result);
      }

      if (request.method !== 'POST') return json({ ok: false, error: 'Method not allowed.' }, 405);
      const body = await readJson(request);

      if (url.pathname === '/v1/coe/client-verify/upload') return json(await archiveClientVerification(env,body));
      if (url.pathname === '/v1/coe/client-verify/attach') return json(await attachVerificationToThread(env,body));
      if (url.pathname === '/v1/coe/client-verify/sent') return json(await recordVerificationSent(env,body));

      if (url.pathname === '/v1/eligibility/snapshot') {
        const snap = await loadEligibilitySnapshot(env, body.contacts || []);
        return json({
          ok: true,
          qboEmails: [...snap.qboEmails],
          wrongEmailKeys: [...snap.wrongEmailKeys],
          wrongPhoneKeys: [...snap.wrongPhoneKeys],
          undeliveredByEmail: [...snap.undeliveredByEmail.entries()]
        });
      }

      if (url.pathname === '/v1/db-upsert/preview-file') {
        const fileRef = requireFileRef(body.fileRef);
        const downloaded = await downloadSlackFile(requireSlackToken(env), fileRef);
        const parsed = readCleanedCallData({ fileData: downloaded.fileData, fileName: downloaded.fileName || fileRef.name });
        const preview = await previewDbUpsert(env, parsed);
        return json({ ok: true, preview, workbookName: parsed.workbookFileName || fileRef.name, totalRows: parsed.callRows.length });
      }

      if (url.pathname === '/v1/outreach/preview-file') {
        const fileRef = requireFileRef(body.fileRef);
        const type = String(body.type || 'email').trim().toLowerCase() === 'call' ? 'call' : 'email';
        const downloaded = await downloadSlackFile(requireSlackToken(env), fileRef);
        const parsed = readOutreachRows({ fileData: downloaded.fileData, fileName: downloaded.fileName || fileRef.name });
        const suppliedMapping = body.mapping && typeof body.mapping === 'object' ? body.mapping : null;
        const detected = suppliedMapping
          ? {
              mapping: suppliedMapping,
              headers: parsed.headers,
              unresolved: [
                ...(Number(suppliedMapping.email) >= 0 ? [] : ['Email Address']),
                ...(Number(suppliedMapping.status) >= 0 ? [] : [type === 'call' ? 'Call Outcome' : 'Email Delivery'])
              ]
            }
          : detectOutreachMapping(parsed.headers, type);

        if (detected.unresolved.length) {
          return json({
            ok: true,
            headers: parsed.headers,
            mapping: detected.mapping,
            unresolved: detected.unresolved,
            totalRows: parsed.rows.length,
            preview: null
          });
        }

        const preview = await previewOutreachUpdate(env, parsed.rows, detected.mapping, type);
        return json({
          ok: true,
          headers: parsed.headers,
          mapping: detected.mapping,
          unresolved: [],
          totalRows: parsed.rows.length,
          preview
        });
      }

      if (url.pathname === '/v1/reuse/prepare') {
        const fileRef = requireFileRef(body.fileRef);
        const client = String(body.client || '').trim();
        const campaign = String(body.campaign || '').trim();
        const channelId = String(body.channelId || '').trim();
        const threadTs = String(body.threadTs || '').trim();
        if (!client || !campaign) throw new Error('COE_Reuse requires Client and Campaign.');
        if (!channelId) throw new Error('COE_Reuse requires a Slack channel.');

        const downloaded = await downloadSlackFile(requireSlackToken(env), fileRef);
        const parsed = readReusableData({
          fileData: downloaded.fileData,
          fileName: downloaded.fileName || fileRef.name
        });

        let result = buildReuseOutput({ parsed, client, campaign, now: new Date() });
        result = await applyCleanerRemovalGate(env, result);

        const workbookUpload = await sendFile(
          env,
          channelId,
          result.workbookBytes,
          result.workbookFileName,
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          result.workbookFileName,
          threadTs
        );
        const csvUpload = await sendFile(
          env,
          channelId,
          result.csvBytes,
          result.csvFileName,
          'text/csv; charset=utf-8',
          result.csvFileName,
          threadTs
        );

        const csvFileRef = {
          id: String(csvUpload?.uploaded_file_id || csvUpload?.files?.[0]?.id || ''),
          name: result.csvFileName
        };
        if (!csvFileRef.id) throw new Error('COE_Reuse could not capture the generated CSV file reference.');

        const bridgePreview = await previewDbUpsert(env, result);
        const stats = result.eligibilityStats || {};
        const summary = {
          client,
          campaign,
          tag: result.fileTag,
          callRows: result.callRows.length,
          emailRows: result.emailRows.length,
          qboRemoved: Number(stats.qboRemoved || 0),
          wrongNumbersRemoved: Number(stats.wrongNumbersRemoved || 0),
          undeliveredEmailsRemoved: Number(stats.undeliveredEmailsRemoved || 0)
        };
        const preview = {
          sourceRows: parsed.callRows.length,
          callRows: result.callRows.length,
          emailRows: result.emailRows.length,
          qboRemoved: summary.qboRemoved,
          wrongNumbersRemoved: summary.wrongNumbersRemoved,
          undeliveredEmailsRemoved: summary.undeliveredEmailsRemoved,
          bridgeNew: bridgePreview.newContacts,
          bridgeAppearanceUpdates: bridgePreview.appearanceUpdates,
          bridgeUnchanged: bridgePreview.unchanged,
          estimatedWrites: bridgePreview.estimatedWrites,
          estimatedReads: bridgePreview.estimatedReads
        };

        return json({
          ok: true,
          preview,
          summary,
          csvFileRef,
          workbookFileRef: {
            id: String(workbookUpload?.uploaded_file_id || workbookUpload?.files?.[0]?.id || ''),
            name: result.workbookFileName
          }
        });
      }

      if (url.pathname === '/v1/bridge-master/preview') {
        const preview = await previewBridgeToMaster(env, {
          workbookName: String(body.workbookName || '').trim(),
          limit: Number(body.limit || env.COE_DATA_MAX_ROWS || 10000)
        });
        return json({ ok: true, preview });
      }

      if (url.pathname === '/v1/cleaner/queue-transform') {
        const result = await queueCleanerTransform(env, body);
        return json({ ok: true, ...result });
      }

      if (url.pathname === '/v1/cleaner/queue-import') {
        const fileRef = requireFileRef(body.fileRef);
        const ownerUserId = String(body.ownerUserId || '').trim();
        const reviewNonce = String(body.reviewNonce || '').trim();
        if (!ownerUserId || !reviewNonce) throw new Error('Cleaner queue import requires ownerUserId and reviewNonce.');
        const result = await queueCleanerDatabaseImport({
          context: { env, userId: ownerUserId, actorId: ownerUserId },
          session: {
            userId: ownerUserId,
            reviewNonce,
            reviewCsvFile: fileRef,
            ...(Object.hasOwn(body,"selectedClient")?{selectedClient:body.selectedClient}:{}),
            reviewSummary: { callRows: Number(body.totalRows || 0), csvFileName: fileRef.name }
          }
        });
        return json({ ok: true, ...result });
      }

      if (url.pathname === '/v1/authorized/dispatch') {
        const pending = body.pending;
        if (!pending || typeof pending !== 'object' || !pending.id || !pending.userId || !pending.command) {
          throw new Error('Authorized dispatch requires a complete pending action.');
        }
        const result = await dispatchAuthorizedCoeDataAction(env, pending);
        return json({ ok: true, ...result });
      }

      return json({ ok: false, error: 'Not found.' }, 404);
    } catch (error) {
      console.error('Chuck Data Engine Error:', error);
      return json({ ok: false, error: safeMessage(error) }, 500);
    }
  },

  async queue(batch, env) {
    await handleCleanerDatabaseQueue(batch, env);
  },

  async scheduled(event, env) {
    if(event?.cron===BRIDGE_MASTER_DAILY_CRON){
      const report=await scheduleBridgeMasterDaily(event,env);
      console.log('BRIDGE_MASTER_DAILY_TRIGGER',JSON.stringify(report));
      return;
    }
    if(event?.cron===SAGI_FAST_BACKFILL_CRON){
      const result=await runFastSagiBackfill(env);
      // Safe counters only; no provider call metadata, keys or contacts.
      console.log('SAGI_FAST_BACKFILL',JSON.stringify(result));
      // Read-only verification of the pilot workspace's actual D1 records,
      // not merely the number of attempted UPSERT statements.
      if(result.attempted>0){
        try{
          const count=await env.CHUCK_DATA_DB.prepare(
            "SELECT COUNT(*) AS n FROM sagi_call_logs WHERE workspace_label='SAGI_Bremer'"
          ).first();
          console.log('SAGI_BREMER_VERIFIED_D1_ROWS='+Number(count?.n||0));
        }catch{
          console.warn('SAGI_D1_COUNT_CHECK=UNAVAILABLE');
        }
      }
      if(result.status==='partial_failure'||result.status==='rate_limited')
        console.warn('SAGI_FAST_BACKFILL_WARNING='+result.status);
      // SAGI-003 field backfill shares this existing trigger; off unless enabled.
      let fieldsInserted=0;
      try{
        const fields=await runSagiFieldsBackfill(env);
        fieldsInserted=(fields.results||[]).reduce((n,r)=>n+(Number(r?.inserts)||0),0);
        if(fields.status!=='disabled'){
          const {results,...counts}=fields;
          // Counts, labels and status codes only; never call values or keys.
          console.log('SAGI_FIELDS_BACKFILL',JSON.stringify({...counts,
            workspaces:(results||[]).map(r=>Array.isArray(r.results)
              ?{workspace:r.workspace,rateLimited:r.rateLimited,attempts:r.results}
              :'ascHonored' in r
              ?{workspace:r.workspace,sourceTotal:r.sourceTotal,descHonored:r.descHonored,ascHonored:r.ascHonored,
                dateWindowHonored:r.dateWindowHonored,unreachableEstimate:r.unreachableEstimate}
              :{workspace:r.workspace,pass:r.pass,status:r.status,code:r.code||null,pages:r.pages,
                inserts:r.inserts,fills:r.fills,sourceTotal:r.sourceTotal})}));
        }
      }catch(e){
        console.warn('SAGI_FIELDS_BACKFILL_ERROR='+(/^SAGI_[A-Z0-9_]+$/.test(e?.message||'')?e.message:'UNKNOWN'));
      }
      // New rows get their ids in the same tick; a 10-minute sweep picks up changed links.
      if(fieldsInserted>0||new Date(Number(event?.scheduledTime)||Date.now()).getUTCMinutes()%10===0)
        await stampSagiIdentity(env);
      return;
    }
    if(SAGI_SYNC_CRONS.has(event?.cron)){
      const report=await runScheduledSagi(event,env);
      if(report.status==='disabled')return;
      await stampSagiIdentity(env);
      // Only bounded counts and phase, never SAGI contact rows or keys.
      console.log('SAGI sync:',JSON.stringify({
        phase:report.status,attempted:report.attempted,
        total:report.total??report.totalWorkspaces,
        completed:report.completed,success:report.success,
        partial:report.partial,failed:report.failed,locked:report.locked,skipped:report.skipped,
        incrementalAttempted:report.incrementalAttempted,
        incrementalFailed:report.incrementalFailed
      }));
      if(report.status==='backfilling')return;
      if(report.status==='backfill_rate_limited')throw Error('SAGI_BACKFILL_RATE_LIMITED');
      if(report.status==='completed_with_skips'){
        // Labels only: which configured workspaces have no usable secret yet.
        console.warn('SAGI_WORKSPACES_SKIPPED_MISSING_KEY='+JSON.stringify(
          (report.results||[]).filter(r=>r.status==='skipped_missing_key').map(r=>r.workspace)));
        return;
      }
      if(report.status!=='completed')throw Error('SAGI_HOURLY_SYNC_PARTIAL');
      return;
    }
    if(event?.cron!=='0 4 * * *')return;
    // Never automatically expire Circleback source evidence. The legacy D1
    // extracted-facts cleanup is disabled unless explicitly opted in.
    if (String(env.CHUCK_INTEL_AUTO_PRUNE_ENABLED||'') !== 'true') return;
    if (String(env.CHUCK_INTEL_ENABLED||'').toLowerCase() !== 'true') return;
    await pruneOldMeetings(env,{retentionDays:Number(env.CHUCK_INTEL_RETENTION_DAYS||0)});
  }
};

function requireSlackToken(env) {
  const token = String(env?.SLACK_BOT_TOKEN || '').trim();
  if (!token) throw new Error('SLACK_BOT_TOKEN is not configured on chuck-data-engine.');
  return token;
}

function requireFileRef(fileRef) {
  const ref = fileRef && typeof fileRef === 'object' ? fileRef : null;
  if (!ref?.id) throw new Error('Slack file reference is missing.');
  return { ...ref, id: String(ref.id), name: String(ref.name || '') };
}

async function readJson(request) {
  try { return await request.json(); } catch { throw new Error('Invalid JSON request body.'); }
}

function json(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' }
  });
}

function safeMessage(error) {
  return String(error instanceof Error ? error.message : error || 'Unknown error').replace(/\s+/g, ' ').slice(0, 500);
}
