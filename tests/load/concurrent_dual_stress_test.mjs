#!/usr/bin/env node
/**
 * ==============================================================================
 * NEXUS CHAT — SIMULTANEOUS API & WEBSOCKET STRESS TEST HARNESS
 * ==============================================================================
 * Executes concurrent high-load Data Read & Data Write operations across:
 *   1. Nexus Go REST API (http://127.0.0.1:8080)
 *      - Writes: Auth/Registration, Group Creation, Chat Creation, Presigned File Uploads
 *      - Reads: User Profile (Me), List Workspaces, List Groups, User Search, Message History
 *   2. Nexus Elixir Socket Gateway (ws://127.0.0.1:3001)
 *      - Writes: Authenticate Handshake, Room Joins, Messages, Reactions, Thread Replies, Typing
 *      - Reads: Presence Queries (get_online_users), Inbound Real-Time Event Streams
 * ==============================================================================
 */

import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Test configuration
const API_URL = process.env.API_URL || 'http://127.0.0.1:8080';
const SOCKET_PORT = process.env.SOCKET_PORT || '3001';
const SOCKET_URL = process.env.SOCKET_URL || `ws://127.0.0.1:${SOCKET_PORT}/socket.io/?EIO=4&transport=websocket`;
const API_WORKERS = parseInt(process.env.API_WORKERS || '50', 10);
const SOCKET_WORKERS = parseInt(process.env.SOCKET_WORKERS || '50', 10);
const DURATION_SEC = parseInt(process.env.DURATION || '20', 10);
const JWT_SECRET = process.env.JWT_SECRET || 'supersecret-dev-key';
const REPORT_PATH = process.env.REPORT_PATH || path.join(__dirname, 'reports', 'stress_test_result.json');

// HTTP Agent for API connections
const agent = new http.Agent({
  keepAlive: true,
  maxSockets: API_WORKERS + 50,
  keepAliveMsecs: 30000,
});

function calculatePercentile(sorted, p) {
  if (!sorted || sorted.length === 0) return 0;
  const index = Math.min(Math.floor((p / 100) * sorted.length), sorted.length - 1);
  return Number((sorted[index]).toFixed(2));
}

function calculateStats(latencies) {
  if (!latencies || latencies.length === 0) {
    return { count: 0, min: 0, avg: 0, p50: 0, p90: 0, p95: 0, p99: 0, max: 0 };
  }
  latencies.sort((a, b) => a - b);
  const sum = latencies.reduce((acc, v) => acc + v, 0);
  return {
    count: latencies.length,
    min: Number(latencies[0].toFixed(2)),
    avg: Number((sum / latencies.length).toFixed(2)),
    p50: calculatePercentile(latencies, 50),
    p90: calculatePercentile(latencies, 90),
    p95: calculatePercentile(latencies, 95),
    p99: calculatePercentile(latencies, 99),
    max: Number(latencies[latencies.length - 1].toFixed(2)),
  };
}

// Generate HS256 JWT
function generateToken(userId, email, name) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(
    JSON.stringify({
      user_id: userId,
      email: email,
      name: name || `User ${userId}`,
      iss: 'nexus-api',
      sub: userId,
      iat: now,
      exp: now + 7200,
    })
  ).toString('base64url');
  const signature = crypto.createHmac('sha256', JWT_SECRET).update(`${header}.${payload}`).digest('base64url');
  return `${header}.${payload}.${signature}`;
}

// Fetch JSON from HTTP endpoint
function fetchJson(url) {
  return new Promise((resolve) => {
    http.get(url, (res) => {
      let raw = '';
      res.on('data', (d) => (raw += d));
      res.on('end', () => {
        try {
          resolve(JSON.parse(raw));
        } catch {
          resolve(null);
        }
      });
    }).on('error', () => resolve(null));
  });
}

// Perform HTTP Request against nexus-api
function apiRequest(method, path, body, token) {
  return new Promise((resolve) => {
    const url = new URL(path, API_URL);
    const headers = {
      Accept: 'application/json',
      Connection: 'keep-alive',
    };
    if (token) headers.Authorization = `Bearer ${token}`;
    let data = null;
    if (body) {
      data = JSON.stringify(body);
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(data);
    }

    const start = performance.now();
    const req = http.request(
      {
        hostname: url.hostname,
        port: url.port || 80,
        path: url.pathname + url.search,
        method: method,
        agent: agent,
        headers: headers,
        timeout: 8000,
      },
      (res) => {
        let respData = '';
        res.on('data', (c) => (respData += c));
        res.on('end', () => {
          const latency = performance.now() - start;
          let parsed = null;
          try {
            parsed = JSON.parse(respData);
          } catch {}
          resolve({
            ok: res.statusCode >= 200 && res.statusCode < 300,
            status: res.statusCode,
            latency,
            data: parsed,
          });
        });
      }
    );

    req.on('error', (err) => {
      const latency = performance.now() - start;
      resolve({ ok: false, status: 0, latency, error: err.message });
    });

    req.on('timeout', () => {
      req.destroy();
      const latency = performance.now() - start;
      resolve({ ok: false, status: 408, latency, error: 'TIMEOUT' });
    });

    if (data) req.write(data);
    req.end();
  });
}

// Global metrics collectors
const metrics = {
  api: {
    reads: { total: 0, success: 0, errors: 0, latencies: [] },
    writes: { total: 0, success: 0, errors: 0, latencies: [] },
  },
  socket: {
    connections: { attempted: 0, connected: 0, peakConnected: 0, errors: 0 },
    writes: { total: 0, ackSuccess: 0, ackErrors: 0, latencies: [] },
    reads: {
      presenceQueries: { total: 0, success: 0, errors: 0, latencies: [] },
      inboundBroadcasts: 0,
    },
  },
};

// Seed initial test fixtures
async function bootstrapSeed() {
  console.log('🌱 Bootstrapping initial test context on nexus-api...');
  const ts = Date.now();
  const seedEmail = `master_seed_${ts}@nexus.local`;
  const seedPass = 'NexusStress123!';
  const regRes = await apiRequest('POST', '/api/auth/register', {
    email: seedEmail,
    password: seedPass,
    display_name: 'Master Seed User',
  });

  if (!regRes.ok || !regRes.data?.token) {
    throw new Error(`Failed to bootstrap seed user: ${JSON.stringify(regRes)}`);
  }

  const token = regRes.data.token;
  const user = regRes.data.user;

  // Retrieve default workspace & group
  const wsRes = await apiRequest('GET', '/api/workspaces', null, token);
  const workspaces = wsRes.data?.workspaces || [];
  const defaultWsId = workspaces[0]?.id;

  const grpRes = await apiRequest('GET', `/api/groups?workspace_id=${defaultWsId}`, null, token);
  const groups = grpRes.data?.groups || [];
  const defaultGrpId = groups[0]?.id;
  const defaultChatId = groups[0]?.chats?.[0]?.id || `chat-bootstrap-${ts}`;

  return {
    masterToken: token,
    masterUserId: user.id,
    masterEmail: seedEmail,
    defaultWsId,
    defaultGrpId,
    defaultChatId,
  };
}

// API Worker Routine
async function runApiWorker(workerId, seed, isRunningRef) {
  let userToken = seed.masterToken;
  let workspaceId = seed.defaultWsId;
  let groupId = seed.defaultGrpId;
  let chatId = seed.defaultChatId;

  // Pre-register worker's own user to isolate writes
  const ts = Date.now() + workerId;
  const email = `api_worker_${workerId}_${ts}@nexus.local`;
  const regRes = await apiRequest('POST', '/api/auth/register', {
    email,
    password: 'WorkerPassword123!',
    display_name: `Worker ${workerId}`,
  });
  if (regRes.ok && regRes.data?.token) {
    userToken = regRes.data.token;
    const ws = await apiRequest('GET', '/api/workspaces', null, userToken);
    if (ws.ok && ws.data?.workspaces?.length > 0) {
      workspaceId = ws.data.workspaces[0].id;
      const grp = await apiRequest('GET', `/api/groups?workspace_id=${workspaceId}`, null, userToken);
      if (grp.ok && grp.data?.groups?.length > 0) {
        groupId = grp.data.groups[0].id;
        if (grp.data.groups[0].chats?.length > 0) {
          chatId = grp.data.groups[0].chats[0].id;
        }
      }
    }
  }

  while (isRunningRef.running) {
    const isWrite = Math.random() < 0.45; // 45% writes, 55% reads

    if (isWrite) {
      // API WRITE OPERATIONS
      const writeType = Math.floor(Math.random() * 4);
      let res;
      const opStart = performance.now();

      if (writeType === 0) {
        // 1. Create a group channel
        const opTs = Date.now();
        res = await apiRequest(
          'POST',
          '/api/groups',
          {
            workspace_id: workspaceId,
            name: `chan-${workerId}-${opTs % 100000}`,
          },
          userToken
        );
        if (res.ok && res.data?.group?.id) {
          groupId = res.data.group.id;
        }
      } else if (writeType === 1) {
        // 2. Create a chat room inside group
        const opTs = Date.now();
        res = await apiRequest(
          'POST',
          '/api/chats',
          {
            group_id: groupId,
            title: `Chat ${workerId}-${opTs % 100000}`,
          },
          userToken
        );
        if (res.ok && res.data?.id) {
          chatId = res.data.id;
        }
      } else if (writeType === 2) {
        // 3. Presign MinIO upload
        res = await apiRequest(
          'POST',
          '/api/v1/files/presign-upload',
          {
            file_name: `stress_${workerId}_${Date.now()}.png`,
            content_type: 'image/png',
            size_bytes: 2048,
            purpose: 'avatar',
          },
          userToken
        );
      } else {
        // 4. Quick Register (New account churn)
        const newTs = Date.now();
        res = await apiRequest('POST', '/api/auth/register', {
          email: `churn_${workerId}_${newTs}@nexus.local`,
          password: 'ChurnPassword123!',
          display_name: `Churn User ${newTs % 10000}`,
        });
      }

      const dur = performance.now() - opStart;
      metrics.api.writes.total++;
      metrics.api.writes.latencies.push(dur);
      if (res.ok) {
        metrics.api.writes.success++;
      } else {
        metrics.api.writes.errors++;
      }
    } else {
      // API READ OPERATIONS
      const readType = Math.floor(Math.random() * 5);
      let res;
      const opStart = performance.now();

      if (readType === 0) {
        // 1. Authenticated Profile (Me)
        res = await apiRequest('GET', '/api/auth/me', null, userToken);
      } else if (readType === 1) {
        // 2. List Workspaces
        res = await apiRequest('GET', '/api/workspaces', null, userToken);
      } else if (readType === 2) {
        // 3. List Groups
        res = await apiRequest('GET', `/api/groups?workspace_id=${workspaceId}`, null, userToken);
      } else if (readType === 3) {
        // 4. Search Users
        res = await apiRequest('GET', '/api/v1/users/search?q=worker', null, userToken);
      } else {
        // 5. Message History for Chat
        res = await apiRequest('GET', `/api/chats/${chatId}/messages?limit=20`, null, userToken);
      }

      const dur = performance.now() - opStart;
      metrics.api.reads.total++;
      metrics.api.reads.latencies.push(dur);
      if (res.ok) {
        metrics.api.reads.success++;
      } else {
        metrics.api.reads.errors++;
      }
    }

    // Small micro-throttle between requests (10-30ms)
    await new Promise((r) => setTimeout(r, 10 + Math.random() * 20));
  }
}

// Socket Worker Routine
function runSocketWorker(workerId, seed, isRunningRef) {
  metrics.socket.connections.attempted++;
  const userId = `usr-socket-${workerId}`;
  const userEmail = `sock_user_${workerId}@nexus.local`;
  const token = generateToken(userId, userEmail, `Socket Worker ${workerId}`);
  const chatId = `stress-room-${workerId % 10}`; // 10 shared active rooms

  let ws;
  try {
    ws = new WebSocket(SOCKET_URL);
  } catch (err) {
    metrics.socket.connections.errors++;
    return null;
  }

  let ackSeq = 1;
  const pendingAcks = new Map(); // id -> { start, type }
  let lastMessageId = null;

  ws.onopen = () => {};

  ws.onmessage = (event) => {
    const data = event.data.toString();

    // 1. Engine.IO Handshake
    if (data.startsWith('0')) {
      ws.send(`40{"token":"${token}"}`);
      return;
    }

    // 2. Socket.IO Connected & Authenticated
    if (data.startsWith('40')) {
      metrics.socket.connections.connected++;
      if (metrics.socket.connections.connected > metrics.socket.connections.peakConnected) {
        metrics.socket.connections.peakConnected = metrics.socket.connections.connected;
      }
      // Join Room
      ws.send(`42${JSON.stringify(['join_chat', { chatId, groupId: 'stress-grp' }])}`);
      return;
    }

    // 3. Engine.IO Heartbeat Ping -> Pong
    if (data === '2') {
      ws.send('3');
      return;
    }

    // 4. Socket.IO Acks: 43<id>[payload]
    if (data.startsWith('43')) {
      const match = data.match(/^43(\d+)(.*)/);
      if (match) {
        const id = match[1];
        const pending = pendingAcks.get(id);
        if (pending) {
          const dur = performance.now() - pending.start;
          pendingAcks.delete(id);

          if (pending.type === 'presence_read') {
            metrics.socket.reads.presenceQueries.total++;
            metrics.socket.reads.presenceQueries.success++;
            metrics.socket.reads.presenceQueries.latencies.push(dur);
          } else {
            // Write ACK (send_message, react_message, thread_reply)
            metrics.socket.writes.ackSuccess++;
            metrics.socket.writes.latencies.push(dur);

            try {
              const body = JSON.parse(match[2]);
              if (body?.[0]?.messageId) {
                lastMessageId = body[0].messageId;
              }
            } catch {}
          }
        }
      }
      return;
    }

    // 5. Inbound Real-Time Broadcasts: 42[event, payload]
    if (data.startsWith('42')) {
      metrics.socket.reads.inboundBroadcasts++;
    }
  };

  ws.onerror = () => {
    metrics.socket.connections.errors++;
  };

  ws.onclose = () => {
    if (metrics.socket.connections.connected > 0) {
      metrics.socket.connections.connected--;
    }
  };

  // Activity loop: interleave socket writes and reads
  const activityInterval = setInterval(() => {
    if (!isRunningRef.running || ws.readyState !== WebSocket.OPEN) return;

    const action = Math.random();
    const curAckId = String(ackSeq++);

    if (action < 0.25) {
      // SOCKET READ QUERY: Delta-CRDT online presence
      pendingAcks.set(curAckId, { start: performance.now(), type: 'presence_read' });
      ws.send(`42${curAckId}${JSON.stringify(['get_online_users', { chatId }])}`);
    } else if (action < 0.70) {
      // SOCKET WRITE: Send Message
      pendingAcks.set(curAckId, { start: performance.now(), type: 'send_message' });
      metrics.socket.writes.total++;
      ws.send(
        `42${curAckId}${JSON.stringify([
          'send_message',
          {
            chatId,
            content: `Stress msg from worker ${workerId} seq ${curAckId}`,
            tempId: `tmp-${workerId}-${curAckId}`,
          },
        ])}`
      );
    } else if (action < 0.85 && lastMessageId) {
      // SOCKET WRITE: Emoji Reaction
      pendingAcks.set(curAckId, { start: performance.now(), type: 'react_message' });
      metrics.socket.writes.total++;
      const emojis = ['👍', '🚀', '❤️', '🔥', '🎉'];
      const emoji = emojis[Math.floor(Math.random() * emojis.length)];
      ws.send(
        `42${curAckId}${JSON.stringify([
          'react_message',
          {
            chatId,
            messageId: lastMessageId,
            emoji,
            action: 'add',
          },
        ])}`
      );
    } else {
      // SOCKET WRITE: Typing indicators
      ws.send(`42${JSON.stringify(['typing_start', { chatId }])}`);
      setTimeout(() => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(`42${JSON.stringify(['typing_stop', { chatId }])}`);
        }
      }, 50);
    }
  }, 100 + Math.random() * 80);

  return { ws, interval: activityInterval };
}

// MAIN STRESS RUNNER
async function main() {
  console.log('='.repeat(76));
  console.log('⚡ NEXUS CHAT CONCURRENT DUAL STRESS TEST (API + SOCKET)');
  console.log('='.repeat(76));
  console.log(`Targets      : API: ${API_URL} | Socket: ${SOCKET_URL}`);
  console.log(`Concurrency  : ${API_WORKERS} API Workers | ${SOCKET_WORKERS} Socket Workers`);
  console.log(`Duration     : ${DURATION_SEC} seconds`);
  console.log(`Operations   : Full Data Reads & Data Writes across both systems`);
  console.log('='.repeat(76));

  // Collect initial telemetry
  const initialGoMetrics = await fetchJson(`${API_URL}/metrics/runtime`);
  const initialBeamMetrics = await fetchJson(`http://127.0.0.1:${SOCKET_PORT}/metrics`);

  const seed = await bootstrapSeed();
  console.log(`✅ Seed complete. Initial workspace: ${seed.defaultWsId}, Chat: ${seed.defaultChatId}`);

  const isRunningRef = { running: true };
  const startTime = performance.now();

  // 1. Launch Socket Workers
  console.log(`🔌 Launching ${SOCKET_WORKERS} concurrent WebSocket clients...`);
  const socketHandles = [];
  for (let i = 0; i < SOCKET_WORKERS; i++) {
    const handle = runSocketWorker(i, seed, isRunningRef);
    if (handle) socketHandles.push(handle);
  }

  // 2. Launch API Workers
  console.log(`🚀 Launching ${API_WORKERS} concurrent REST API workers...`);
  const apiPromises = [];
  for (let i = 0; i < API_WORKERS; i++) {
    apiPromises.push(runApiWorker(i, seed, isRunningRef));
  }

  // Progress ticker
  const ticker = setInterval(() => {
    const elapsed = ((performance.now() - startTime) / 1000).toFixed(1);
    const apiWrites = metrics.api.writes.total;
    const apiReads = metrics.api.reads.total;
    const sockWrites = metrics.socket.writes.total;
    const sockReads = metrics.socket.reads.inboundBroadcasts + metrics.socket.reads.presenceQueries.total;
    const totalOps = apiWrites + apiReads + sockWrites + sockReads;
    const currentRps = (totalOps / Math.max(parseFloat(elapsed), 0.1)).toFixed(1);

    process.stdout.write(
      `\r⏳ [${elapsed}s/${DURATION_SEC}s] Ops: ${totalOps.toLocaleString()} (${currentRps}/s) | API [R:${apiReads} W:${apiWrites}] | Socket [R:${sockReads} W:${sockWrites}] | Conns: ${metrics.socket.connections.connected}/${SOCKET_WORKERS}`
    );
  }, 1000);

  // Run for DURATION_SEC
  await new Promise((r) => setTimeout(r, DURATION_SEC * 1000));
  isRunningRef.running = false;
  clearInterval(ticker);

  console.log('\n\n⏳ Draining connections and compiling telemetry...');

  // Teardown sockets
  for (const h of socketHandles) {
    clearInterval(h.interval);
    try {
      h.ws.close();
    } catch {}
  }
  agent.destroy();

  // Await API workers
  await Promise.all(apiPromises);

  const durationSec = Number(((performance.now() - startTime) / 1000).toFixed(2));

  // Collect final telemetry
  const finalGoMetrics = await fetchJson(`${API_URL}/metrics/runtime`);
  const finalBeamMetrics = await fetchJson(`http://127.0.0.1:${SOCKET_PORT}/metrics`);

  // Compute Statistics
  const apiReadStats = calculateStats(metrics.api.reads.latencies);
  const apiWriteStats = calculateStats(metrics.api.writes.latencies);
  const socketWriteStats = calculateStats(metrics.socket.writes.latencies);
  const presenceReadStats = calculateStats(metrics.socket.reads.presenceQueries.latencies);

  const totalApiOps = metrics.api.reads.total + metrics.api.writes.total;
  const totalApiErrors = metrics.api.reads.errors + metrics.api.writes.errors;

  const totalSocketWrites = metrics.socket.writes.total;
  const totalSocketReads = metrics.socket.reads.inboundBroadcasts + metrics.socket.reads.presenceQueries.total;
  const totalSocketOps = totalSocketWrites + totalSocketReads;
  const totalSocketErrors =
    metrics.socket.connections.errors +
    Math.max(0, metrics.socket.writes.total - metrics.socket.writes.ackSuccess);

  const totalOps = totalApiOps + totalSocketOps;
  const totalErrors = totalApiErrors + totalSocketErrors;
  const totalSuccessOps = totalOps - totalErrors;
  const overallThroughput = Number((totalOps / durationSec).toFixed(2));
  const overallSuccessRate = Number(((totalSuccessOps / Math.max(totalOps, 1)) * 100).toFixed(2));
  const overallErrorRate = Number(((totalErrors / Math.max(totalOps, 1)) * 100).toFixed(2));

  const finalOutput = {
    test_summary: {
      status: totalErrors <= totalOps * 0.05 ? "PASSED" : "FAILED_EXCESSIVE_ERRORS",
      test_type: "Simultaneous Concurrent API & WebSocket Stress Test (Read + Write)",
      duration_seconds: durationSec,
      target_services: {
        api: API_URL,
        socket: SOCKET_URL,
      },
      concurrency: {
        api_workers: API_WORKERS,
        socket_workers: SOCKET_WORKERS,
        total_workers: API_WORKERS + SOCKET_WORKERS,
      },
      aggregate_totals: {
        total_operations: totalOps,
        total_data_reads: metrics.api.reads.total + totalSocketReads,
        total_data_writes: metrics.api.writes.total + totalSocketWrites,
        total_successful_operations: totalSuccessOps,
        total_failed_operations: totalErrors,
        success_rate_percent: overallSuccessRate,
        error_rate_percent: overallErrorRate,
        combined_throughput_ops_per_second: overallThroughput,
      },
    },
    api_benchmark: {
      total_requests: totalApiOps,
      throughput_req_per_sec: Number((totalApiOps / durationSec).toFixed(2)),
      data_reads: {
        operations: metrics.api.reads.total,
        success: metrics.api.reads.success,
        failed: metrics.api.reads.errors,
        latency_ms: {
          min: apiReadStats.min,
          avg: apiReadStats.avg,
          p50: apiReadStats.p50,
          p90: apiReadStats.p90,
          p95: apiReadStats.p95,
          p99: apiReadStats.p99,
          max: apiReadStats.max,
        },
      },
      data_writes: {
        operations: metrics.api.writes.total,
        success: metrics.api.writes.success,
        failed: metrics.api.writes.errors,
        latency_ms: {
          min: apiWriteStats.min,
          avg: apiWriteStats.avg,
          p50: apiWriteStats.p50,
          p90: apiWriteStats.p90,
          p95: apiWriteStats.p95,
          p99: apiWriteStats.p99,
          max: apiWriteStats.max,
        },
      },
    },
    socket_benchmark: {
      peak_connected_clients: metrics.socket.connections.peakConnected,
      connection_errors: metrics.socket.connections.errors,
      total_operations: totalSocketOps,
      throughput_ops_per_sec: Number((totalSocketOps / durationSec).toFixed(2)),
      data_writes: {
        messages_and_actions_sent: totalSocketWrites,
        server_acks_received: metrics.socket.writes.ackSuccess,
        pending_or_lost_acks: Math.max(0, metrics.socket.writes.total - metrics.socket.writes.ackSuccess),
        ack_round_trip_latency_ms: {
          min: socketWriteStats.min,
          avg: socketWriteStats.avg,
          p50: socketWriteStats.p50,
          p90: socketWriteStats.p90,
          p95: socketWriteStats.p95,
          p99: socketWriteStats.p99,
          max: socketWriteStats.max,
        },
      },
      data_reads: {
        inbound_broadcasts_consumed: metrics.socket.reads.inboundBroadcasts,
        presence_queries: metrics.socket.reads.presenceQueries.total,
        presence_query_latency_ms: {
          min: presenceReadStats.min,
          avg: presenceReadStats.avg,
          p50: presenceReadStats.p50,
          p90: presenceReadStats.p90,
          p95: presenceReadStats.p95,
          p99: presenceReadStats.p99,
          max: presenceReadStats.max,
        },
      },
    },
    runtime_telemetry: {
      go_api: {
        heap_allocated_mb: finalGoMetrics?.heap_stats?.alloc_mb || 0,
        total_heap_alloc_mb: finalGoMetrics?.heap_stats?.total_alloc_mb || 0,
        goroutine_count: finalGoMetrics?.goroutine_count || 0,
        db_pool: {
          acquired_conns: finalGoMetrics?.db_pool_stats?.acquired_conns || 0,
          idle_conns: finalGoMetrics?.db_pool_stats?.idle_conns || 0,
          total_conns: finalGoMetrics?.db_pool_stats?.total_conns || 0,
          max_conns: finalGoMetrics?.db_pool_stats?.max_conns || 0,
        },
        redis: {
          hits: finalGoMetrics?.redis_stats?.hits || 0,
          misses: finalGoMetrics?.redis_stats?.misses || 0,
          total_commands: finalGoMetrics?.redis_telemetry?.total_commands || 0,
        },
      },
      elixir_socket: {
        beam_process_count: finalBeamMetrics?.process_count || 0,
        beam_process_limit: finalBeamMetrics?.process_limit || 0,
        memory_mb: finalBeamMetrics?.memory || {},
        run_queue: finalBeamMetrics?.run_queue || 0,
        redis_connected: finalBeamMetrics?.redis_connected || false,
      },
    },
  };

  // Persist JSON report
  fs.writeFileSync(REPORT_PATH, JSON.stringify(finalOutput, null, 2), 'utf-8');
  console.log(`\n📄 Report saved to: ${REPORT_PATH}`);

  // Print final JSON response marker for output parsing
  console.log('\n======================== BEGIN FINAL JSON OUTPUT ========================');
  console.log(JSON.stringify(finalOutput, null, 2));
  console.log('========================= END FINAL JSON OUTPUT =========================\n');
}

main().catch((err) => {
  console.error('Fatal stress test failure:', err);
  process.exit(1);
});
