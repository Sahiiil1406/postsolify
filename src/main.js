import {
  Connection,
  PublicKey,
  Transaction,
  TransactionInstruction,
  clusterApiUrl,
} from "@solana/web3.js";

let connection;
let wallet;
let isSending = false;
let renderStateVersion = 0;
let renderStateTimer;
let lastSentSignature = null;
let logWatchTimer = null;
let loadedIdl = null;
const seenProgramSignatures = new Set();

const log = (msg) => {
  document.getElementById("logs").textContent += `${msg}\n`;
};

function appendProgramLog(msg) {
  const view = document.getElementById("programLogsView");
  view.textContent += `${msg}\n`;
  view.scrollTop = view.scrollHeight;
}

function setLogWatchStatus(msg) {
  const el = document.getElementById("logWatchStatus");
  el.textContent = msg;
}

function getSelectedNetwork() {
  return document.getElementById("networkSelect").value;
}

function getRpcEndpoint() {
  const network = getSelectedNetwork();

  if (network === "local") {
    const localUrl = getTextValue("localRpcUrl");
    if (!localUrl) {
      throw new Error("Local RPC URL is required for local network");
    }
    return localUrl;
  }

  return clusterApiUrl(network);
}

function updateNetworkUi() {
  const network = getSelectedNetwork();
  document.body.classList.toggle("network-local", network === "local");
  scheduleRenderState();
}

function normalizeTypeToLabel(typeNode) {
  if (typeof typeNode === "string") {
    return typeNode;
  }

  if (typeNode?.defined) {
    return String(typeNode.defined);
  }

  if (typeNode?.option) {
    return `option<${normalizeTypeToLabel(typeNode.option)}>`;
  }

  if (typeNode?.vec) {
    return `vec<${normalizeTypeToLabel(typeNode.vec)}>`;
  }

  if (typeNode?.array) {
    const [inner, len] = typeNode.array;
    return `array<${normalizeTypeToLabel(inner)},${len}>`;
  }

  return "bytes";
}

function mapTypeToSupportedInput(typeLabel) {
  const normalized = typeLabel.toLowerCase();

  if (
    ["u8", "u16", "u32", "u64", "i8", "i16", "i32", "i64", "bool"].includes(
      normalized,
    )
  ) {
    return normalized;
  }

  if (["publickey", "pubkey"].includes(normalized)) {
    return "publicKey";
  }

  if (normalized === "string") {
    return "string";
  }

  return "bytes";
}

function extractInstructionAccounts(ix) {
  if (!ix) {
    return [];
  }

  if (Array.isArray(ix.accounts)) {
    return ix.accounts;
  }

  if (Array.isArray(ix?.accounts?.accounts)) {
    return ix.accounts.accounts;
  }

  return [];
}

function setActivePage(pageId) {
  document.querySelectorAll("[data-page]").forEach((section) => {
    section.classList.toggle("hidden-page", section.id !== pageId);
  });

  document.querySelectorAll(".page-nav-btn").forEach((button) => {
    button.classList.toggle("active", button.dataset.pageTarget === pageId);
  });
}

function ensureSetupReadyForExecution() {
  if (!getTextValue("programId")) {
    throw new Error(
      "Program address is required before moving to Execute page",
    );
  }
}

async function getStateSnapshot() {
  const trackedValues = await Promise.all(
    collectTrackedValues().map(async (config) => ({
      name: config.name,
      source: config.source,
      value: await resolveTrackedValue(config),
    })),
  );

  return {
    walletConnected: Boolean(wallet?.publicKey),
    network: getSelectedNetwork(),
    idlLoaded: Boolean(loadedIdl),
    rpcEndpoint: (() => {
      try {
        return getRpcEndpoint();
      } catch {
        return null;
      }
    })(),
    lastSentSignature,
    trackedValues,
  };
}

async function renderState() {
  const stateView = document.getElementById("stateView");

  if (!stateView) {
    return;
  }

  const currentVersion = ++renderStateVersion;

  try {
    const snapshot = await getStateSnapshot();

    if (currentVersion !== renderStateVersion) {
      return;
    }

    console.log("Tracked values:", snapshot.trackedValues);
    stateView.textContent = JSON.stringify(snapshot, null, 2);
  } catch (error) {
    if (currentVersion !== renderStateVersion) {
      return;
    }

    stateView.textContent = `State unavailable: ${error.message}`;
  }
}

function scheduleRenderState() {
  clearTimeout(renderStateTimer);
  renderStateTimer = setTimeout(() => {
    renderState();
  }, 120);
}

function clearLogs() {
  document.getElementById("logs").textContent = "";
}

function getTextValue(id) {
  return document.getElementById(id).value.trim();
}

function setTextValue(id, value) {
  document.getElementById(id).value = value;
  scheduleRenderState();
}

function bytesToHex(bytes) {
  return Array.from(bytes)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function hexToBytes(hex) {
  const cleaned = hex.trim().replace(/^0x/i, "").replace(/\s+/g, "");

  if (!cleaned) {
    return new Uint8Array();
  }

  if (cleaned.length % 2 !== 0) {
    throw new Error("Hex value must contain an even number of characters");
  }

  const bytes = new Uint8Array(cleaned.length / 2);

  for (let i = 0; i < cleaned.length; i += 2) {
    const value = Number.parseInt(cleaned.slice(i, i + 2), 16);

    if (Number.isNaN(value)) {
      throw new Error("Invalid hex value");
    }

    bytes[i / 2] = value;
  }

  return bytes;
}

function concatBytes(...parts) {
  const totalLength = parts.reduce((sum, part) => sum + part.length, 0);
  const merged = new Uint8Array(totalLength);
  let offset = 0;

  for (const part of parts) {
    merged.set(part, offset);
    offset += part.length;
  }

  return merged;
}

async function generateDiscriminator(functionName) {
  const input = new TextEncoder().encode(`global:${functionName}`);
  const digest = await crypto.subtle.digest("SHA-256", input);
  return new Uint8Array(digest).slice(0, 8);
}

function parseBool(value) {
  const normalized = value.trim().toLowerCase();

  if (["true", "1", "yes", "y"].includes(normalized)) {
    return true;
  }

  if (["false", "0", "no", "n"].includes(normalized)) {
    return false;
  }

  throw new Error("Boolean values must be true or false");
}

function encodeInteger(value, byteLength, signed) {
  const buffer = new ArrayBuffer(byteLength);
  const view = new DataView(buffer);

  switch (byteLength) {
    case 1:
      signed ? view.setInt8(0, Number(value)) : view.setUint8(0, Number(value));
      break;
    case 2:
      signed
        ? view.setInt16(0, Number(value), true)
        : view.setUint16(0, Number(value), true);
      break;
    case 4:
      signed
        ? view.setInt32(0, Number(value), true)
        : view.setUint32(0, Number(value), true);
      break;
    case 8:
      signed
        ? view.setBigInt64(0, BigInt(value), true)
        : view.setBigUint64(0, BigInt(value), true);
      break;
    default:
      throw new Error(`Unsupported integer size: ${byteLength}`);
  }

  return new Uint8Array(buffer);
}

function encodeString(value) {
  const bytes = new TextEncoder().encode(value);
  const length = new Uint8Array(4);
  new DataView(length.buffer).setUint32(0, bytes.length, true);
  return concatBytes(length, bytes);
}

function encodeBytes(value) {
  return hexToBytes(value);
}

function encodeParameter(type, value) {
  const normalizedType = type.trim().toLowerCase();

  switch (normalizedType) {
    case "u8":
      return encodeInteger(value, 1, false);
    case "u16":
      return encodeInteger(value, 2, false);
    case "u32":
      return encodeInteger(value, 4, false);
    case "u64":
      return encodeInteger(value, 8, false);
    case "i8":
      return encodeInteger(value, 1, true);
    case "i16":
      return encodeInteger(value, 2, true);
    case "i32":
      return encodeInteger(value, 4, true);
    case "i64":
      return encodeInteger(value, 8, true);
    case "bool":
      return new Uint8Array([parseBool(value) ? 1 : 0]);
    case "publickey":
    case "pubkey":
      return new PublicKey(value).toBytes();
    case "string":
      return encodeString(value);
    case "bytes":
      return encodeBytes(value);
    default:
      throw new Error(`Unsupported parameter type: ${type}`);
  }
}

function getPublicKey(id) {
  const value = getTextValue(id);

  if (!value) {
    throw new Error(`Missing value for ${id}`);
  }

  try {
    return new PublicKey(value);
  } catch {
    throw new Error(`Invalid public key in field: ${id}`);
  }
}

function getPublicKeyFromValue(value) {
  try {
    return new PublicKey(value);
  } catch {
    throw new Error(`Invalid public key: ${value}`);
  }
}

function createAccountRow(values = {}) {
  const row = document.createElement("div");
  row.className = "row";
  row.dataset.accountRow = "true";

  row.innerHTML = `
    <input class="field account-name" placeholder="Account name" value="${values.name ?? ""}" />
    <input class="field account-pubkey" placeholder="Account public key" value="${values.pubkey ?? ""}" />
    <label class="check"><input type="checkbox" class="account-signer" ${values.isSigner ? "checked" : ""} /> Signer</label>
    <label class="check"><input type="checkbox" class="account-writable" ${values.isWritable !== false ? "checked" : ""} /> Writable</label>
    <button type="button" class="remove-btn">Remove</button>
  `;

  row.querySelector(".remove-btn").onclick = () => {
    row.remove();
    scheduleRenderState();
  };
  return row;
}

function createParamRow(values = {}) {
  const row = document.createElement("div");
  row.className = "row";
  row.dataset.paramRow = "true";

  row.innerHTML = `
    <input class="field param-name" placeholder="Parameter name" value="${values.name ?? ""}" />
    <select class="field param-type">
      <option value="u8">u8</option>
      <option value="u16">u16</option>
      <option value="u32">u32</option>
      <option value="u64">u64</option>
      <option value="i8">i8</option>
      <option value="i16">i16</option>
      <option value="i32">i32</option>
      <option value="i64">i64</option>
      <option value="bool">bool</option>
      <option value="publicKey">publicKey</option>
      <option value="string">string</option>
      <option value="bytes">bytes</option>
    </select>
    <input class="field param-value" placeholder="Value" value="${values.value ?? ""}" />
    <button type="button" class="remove-btn">Remove</button>
  `;

  row.querySelector(".param-type").value = values.type ?? "u64";
  row.querySelector(".remove-btn").onclick = () => {
    row.remove();
    scheduleRenderState();
  };
  return row;
}

function createTrackedValueRow(values = {}) {
  const row = document.createElement("div");
  row.className = "row tracked-row";
  row.dataset.trackedRow = "true";

  row.innerHTML = `
    <input class="field tracked-name" placeholder="Value name" value="${values.name ?? ""}" />
    <select class="field tracked-source">
      <option value="manual">manual</option>
      <option value="account">account</option>
    </select>
    <input class="field tracked-manual-value" placeholder="Value" value="${values.value ?? ""}" />
    <input class="field tracked-account-pubkey" placeholder="Account public key" value="${values.accountPubkey ?? ""}" />
    <select class="field tracked-account-type">
      <option value="u8">u8</option>
      <option value="u16">u16</option>
      <option value="u32">u32</option>
      <option value="u64">u64</option>
      <option value="i8">i8</option>
      <option value="i16">i16</option>
      <option value="i32">i32</option>
      <option value="i64">i64</option>
      <option value="publicKey">publicKey</option>
    </select>
    <input class="field tracked-account-offset" type="number" min="0" placeholder="Offset" value="${values.offset ?? "8"}" />
    <button type="button" class="remove-btn">Remove</button>
  `;

  row.querySelector(".tracked-source").value = values.source ?? "manual";
  row.querySelector(".tracked-account-type").value = values.type ?? "u64";

  const updateVisibility = () => {
    const source = row.querySelector(".tracked-source").value;
    row.classList.toggle("source-manual", source === "manual");
    row.classList.toggle("source-account", source === "account");
  };

  row.querySelector(".tracked-source").addEventListener("change", () => {
    updateVisibility();
    scheduleRenderState();
  });

  updateVisibility();

  row.querySelector(".remove-btn").onclick = () => {
    row.remove();
    scheduleRenderState();
  };

  return row;
}

function setIdlStatus(msg) {
  const el = document.getElementById("idlStatus");
  if (el) {
    el.textContent = msg;
  }
}

function populateIdlInstructionSelect(idl) {
  const select = document.getElementById("idlInstructionSelect");
  select.innerHTML = "";

  const fallback = document.createElement("option");
  fallback.value = "";
  fallback.textContent = "No IDL instruction selected";
  select.appendChild(fallback);

  const instructions = Array.isArray(idl?.instructions) ? idl.instructions : [];

  for (const ix of instructions) {
    const option = document.createElement("option");
    option.value = ix.name;
    option.textContent = ix.name;
    select.appendChild(option);
  }

  if (instructions.length > 0) {
    select.value = instructions[0].name;
  }
}

function applyInstructionFromIdl(instructionName) {
  if (!loadedIdl) {
    throw new Error("Load IDL first");
  }

  const instruction = loadedIdl.instructions?.find(
    (ix) => ix.name === instructionName,
  );

  if (!instruction) {
    throw new Error(`Instruction not found in IDL: ${instructionName}`);
  }

  setTextValue("functionName", instruction.name);

  const accountsContainer = document.getElementById("accountsContainer");
  accountsContainer.innerHTML = "";

  for (const account of extractInstructionAccounts(instruction)) {
    accountsContainer.appendChild(
      createAccountRow({
        name: account.name,
        pubkey: "",
        isSigner: Boolean(account.isSigner || account.signer),
        isWritable: Boolean(account.isMut || account.writable),
      }),
    );
  }

  if (accountsContainer.children.length === 0) {
    accountsContainer.appendChild(createAccountRow());
  }

  const paramsContainer = document.getElementById("paramsContainer");
  paramsContainer.innerHTML = "";

  const args = Array.isArray(instruction.args) ? instruction.args : [];
  for (const arg of args) {
    const typeLabel = normalizeTypeToLabel(arg.type);
    paramsContainer.appendChild(
      createParamRow({
        name: arg.name,
        type: mapTypeToSupportedInput(typeLabel),
        value: "",
      }),
    );
  }

  if (paramsContainer.children.length === 0) {
    paramsContainer.appendChild(createParamRow());
  }

  setTextValue("discriminator", "");
  scheduleRenderState();
}

function parseAndUseIdl() {
  const raw = getTextValue("idlInput");

  if (!raw) {
    loadedIdl = null;
    populateIdlInstructionSelect({ instructions: [] });
    setIdlStatus("No IDL loaded");
    return;
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("Invalid IDL JSON");
  }

  if (!Array.isArray(parsed.instructions)) {
    throw new Error("IDL must include an instructions array");
  }

  loadedIdl = parsed;
  populateIdlInstructionSelect(loadedIdl);

  if (!getTextValue("programId") && parsed.address) {
    setTextValue("programId", parsed.address);
  }

  if (parsed.instructions.length > 0) {
    applyInstructionFromIdl(parsed.instructions[0].name);
    setIdlStatus(
      `IDL loaded: ${parsed.name ?? "unknown"} (${parsed.instructions.length} instructions)`,
    );
  } else {
    setIdlStatus("IDL loaded, but no instructions found");
  }
}

function collectAccounts() {
  return Array.from(document.querySelectorAll("[data-account-row]"))
    .map((row, index) => {
      const name = row.querySelector(".account-name").value.trim();
      const pubkey = row.querySelector(".account-pubkey").value.trim();
      const isSigner = row.querySelector(".account-signer").checked;
      const isWritable = row.querySelector(".account-writable").checked;

      if (!name && !pubkey) {
        return null;
      }

      if (!name || !pubkey) {
        throw new Error(`Fill account name and public key in row ${index + 1}`);
      }

      return { name, pubkey, isSigner, isWritable };
    })
    .filter(Boolean);
}

function collectParams() {
  return Array.from(document.querySelectorAll("[data-param-row]"))
    .map((row, index) => {
      const name = row.querySelector(".param-name").value.trim();
      const type = row.querySelector(".param-type").value.trim();
      const value = row.querySelector(".param-value").value.trim();

      if (!name && !value) {
        return null;
      }

      if (!name || !type || !value) {
        throw new Error(
          `Fill parameter name, type, and value in row ${index + 1}`,
        );
      }

      return { name, type, value };
    })
    .filter(Boolean);
}

function collectTrackedValues() {
  return Array.from(document.querySelectorAll("[data-tracked-row]"))
    .map((row, index) => {
      const name = row.querySelector(".tracked-name").value.trim();
      const source = row.querySelector(".tracked-source").value.trim();

      if (!name && source === "manual") {
        return null;
      }

      if (!name) {
        throw new Error(`Fill tracked value name in row ${index + 1}`);
      }

      if (source === "manual") {
        const value = row.querySelector(".tracked-manual-value").value.trim();

        if (!value) {
          return null;
        }

        return { name, source, value };
      }

      return {
        name,
        source,
        accountPubkey: row
          .querySelector(".tracked-account-pubkey")
          .value.trim(),
        type: row.querySelector(".tracked-account-type").value.trim(),
        offset: row.querySelector(".tracked-account-offset").value.trim(),
      };
    })
    .filter(Boolean);
}

function readTrackedNumericValue(data, offset, type) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);

  switch (type) {
    case "u8":
      return view.getUint8(offset).toString();
    case "u16":
      return view.getUint16(offset, true).toString();
    case "u32":
      return view.getUint32(offset, true).toString();
    case "u64":
      return view.getBigUint64(offset, true).toString();
    case "i8":
      return view.getInt8(offset).toString();
    case "i16":
      return view.getInt16(offset, true).toString();
    case "i32":
      return view.getInt32(offset, true).toString();
    case "i64":
      return view.getBigInt64(offset, true).toString();
    case "publickey": {
      const bytes = data.slice(offset, offset + 32);
      return new PublicKey(bytes).toString();
    }
    default:
      throw new Error(`Unsupported tracked value type: ${type}`);
  }
}

async function resolveTrackedValue(config) {
  if (config.source === "manual") {
    return config.value;
  }

  if (!connection) {
    return "Connect wallet to resolve";
  }

  if (!config.accountPubkey) {
    return "Missing account public key";
  }

  const accountPubkey = getPublicKeyFromValue(config.accountPubkey);
  const accountInfo = await connection.getAccountInfo(accountPubkey);

  if (!accountInfo) {
    return "Account not found";
  }

  const offset = Number.parseInt(config.offset || "0", 10);

  if (Number.isNaN(offset) || offset < 0) {
    return "Invalid offset";
  }

  return readTrackedNumericValue(accountInfo.data, offset, config.type);
}

async function getDiscriminator() {
  const manual = getTextValue("discriminator");

  if (manual) {
    return hexToBytes(manual);
  }

  const functionName = getTextValue("functionName");

  if (!functionName) {
    throw new Error(
      "Function name is required to auto-generate the discriminator",
    );
  }

  const generated = await generateDiscriminator(functionName);
  setTextValue("discriminator", bytesToHex(generated));
  return generated;
}

function updateWalletStatus(message) {
  document.getElementById("walletStatus").textContent = message;
  scheduleRenderState();
}

async function sendTransactionWithFallback(transaction) {
  if (typeof wallet.sendTransaction === "function") {
    return wallet.sendTransaction(transaction, connection);
  }

  if (typeof wallet.signTransaction !== "function") {
    throw new Error("Connected wallet cannot sign transactions");
  }

  const signedTransaction = await wallet.signTransaction(transaction);
  const rawTransaction = signedTransaction.serialize();
  return connection.sendRawTransaction(rawTransaction, {
    skipPreflight: false,
    preflightCommitment: "confirmed",
  });
}

function getWatchedProgramPublicKey() {
  const explicitProgram = getTextValue("logProgramId");
  const fallbackProgram = getTextValue("programId");
  const value = explicitProgram || fallbackProgram;

  if (!value) {
    throw new Error("Program address is required to watch logs/events");
  }

  return getPublicKeyFromValue(value);
}

function summarizeLogLines(logs, programIdText) {
  if (!logs || logs.length === 0) {
    return ["No logs in transaction metadata"];
  }

  return logs.filter(
    (line) =>
      line.includes(`Program ${programIdText}`) ||
      line.includes("Program log:") ||
      line.includes("Program data:"),
  );
}

async function pollProgramLogsOnce() {
  if (!connection) {
    throw new Error("Connect wallet first");
  }

  const programPk = getWatchedProgramPublicKey();
  const programIdText = programPk.toString();
  const signatures = await connection.getSignaturesForAddress(programPk, {
    limit: 10,
  });

  const newSignatures = signatures.filter(
    (entry) => !seenProgramSignatures.has(entry.signature),
  );

  if (newSignatures.length === 0) {
    return;
  }

  for (const entry of [...newSignatures].reverse()) {
    seenProgramSignatures.add(entry.signature);

    const tx = await connection.getTransaction(entry.signature, {
      commitment: "confirmed",
      maxSupportedTransactionVersion: 0,
    });

    const timestamp = new Date().toLocaleTimeString();
    appendProgramLog(`[${timestamp}] signature: ${entry.signature}`);

    const status = entry.err ? `error: ${JSON.stringify(entry.err)}` : "ok";
    appendProgramLog(`status: ${status}`);

    const lines = summarizeLogLines(tx?.meta?.logMessages ?? [], programIdText);
    if (lines.length === 0) {
      appendProgramLog("No matching program logs found for this tx");
    } else {
      for (const line of lines) {
        appendProgramLog(line);
      }
    }

    appendProgramLog("---");
  }

  if (seenProgramSignatures.size > 200) {
    seenProgramSignatures.clear();
  }
}

function startProgramLogWatch() {
  if (logWatchTimer) {
    return;
  }

  seenProgramSignatures.clear();
  setLogWatchStatus("Watching program logs...");
  pollProgramLogsOnce().catch((error) => {
    appendProgramLog(`❌ ${error.message}`);
    setLogWatchStatus("Watcher error");
  });

  logWatchTimer = setInterval(() => {
    pollProgramLogsOnce().catch((error) => {
      appendProgramLog(`❌ ${error.message}`);
      setLogWatchStatus("Watcher error");
    });
  }, 4000);
}

function stopProgramLogWatch() {
  if (!logWatchTimer) {
    setLogWatchStatus("Log watcher stopped");
    return;
  }

  clearInterval(logWatchTimer);
  logWatchTimer = null;
  setLogWatchStatus("Log watcher stopped");
}

function setActiveTab(targetId) {
  document.querySelectorAll(".tab-btn").forEach((button) => {
    button.classList.toggle("active", button.dataset.tabTarget === targetId);
  });

  document.querySelectorAll(".tab-panel").forEach((panel) => {
    panel.classList.toggle("active", panel.id === targetId);
  });
}

function formatTokenBalances(tokenBalances = [], accountKeys = []) {
  return tokenBalances.map((entry) => ({
    accountIndex: entry.accountIndex,
    owner: entry.owner ?? null,
    mint: entry.mint,
    account: accountKeys[entry.accountIndex] ?? null,
    amount: entry.uiTokenAmount?.amount ?? null,
    decimals: entry.uiTokenAmount?.decimals ?? null,
    uiAmountString: entry.uiTokenAmount?.uiAmountString ?? null,
  }));
}

async function analyzeTransaction(signature) {
  if (!connection) {
    throw new Error("Connect wallet first");
  }

  const tx = await connection.getTransaction(signature, {
    commitment: "confirmed",
    maxSupportedTransactionVersion: 0,
  });

  if (!tx) {
    throw new Error("Transaction not found on selected network");
  }

  const accountKeys = tx.transaction.message.staticAccountKeys.map((key) =>
    key.toString(),
  );

  const compiledInstructions = tx.transaction.message.compiledInstructions.map(
    (instruction, idx) => ({
      index: idx,
      programId: accountKeys[instruction.programIdIndex],
      accountIndexes: instruction.accountKeyIndexes,
      accounts: instruction.accountKeyIndexes.map(
        (keyIndex) => accountKeys[keyIndex],
      ),
      dataBase58: instruction.data,
    }),
  );

  const debug = {
    signature,
    slot: tx.slot,
    blockTime: tx.blockTime
      ? new Date(tx.blockTime * 1000).toISOString()
      : null,
    version: tx.version,
    fee: tx.meta?.fee ?? null,
    err: tx.meta?.err ?? null,
    computeUnitsConsumed: tx.meta?.computeUnitsConsumed ?? null,
    accountKeys,
    instructions: compiledInstructions,
    innerInstructions: tx.meta?.innerInstructions ?? [],
    preBalances: tx.meta?.preBalances ?? [],
    postBalances: tx.meta?.postBalances ?? [],
    preTokenBalances: formatTokenBalances(
      tx.meta?.preTokenBalances,
      accountKeys,
    ),
    postTokenBalances: formatTokenBalances(
      tx.meta?.postTokenBalances,
      accountKeys,
    ),
    logMessages: tx.meta?.logMessages ?? [],
    loadedAddresses: tx.meta?.loadedAddresses ?? null,
  };

  document.getElementById("txDebuggerView").textContent = JSON.stringify(
    debug,
    null,
    2,
  );
}

function resetFormToOneRow() {
  const accountsContainer = document.getElementById("accountsContainer");
  const paramsContainer = document.getElementById("paramsContainer");
  const trackedContainer = document.getElementById("trackedContainer");

  accountsContainer.innerHTML = "";
  paramsContainer.innerHTML = "";
  trackedContainer.innerHTML = "";
  accountsContainer.appendChild(createAccountRow());
  paramsContainer.appendChild(createParamRow());
  trackedContainer.appendChild(createTrackedValueRow());
  populateIdlInstructionSelect({ instructions: [] });
  setIdlStatus("No IDL loaded");
  scheduleRenderState();
}

document.addEventListener("input", scheduleRenderState);
document.addEventListener("change", scheduleRenderState);

document.querySelectorAll(".page-nav-btn").forEach((button) => {
  button.addEventListener("click", () => {
    if (button.dataset.pageTarget === "executionPage") {
      try {
        ensureSetupReadyForExecution();
      } catch (error) {
        log(`❌ ${error.message}`);
        return;
      }
    }

    setActivePage(button.dataset.pageTarget);
  });
});

document.getElementById("nextPageBtn").onclick = () => {
  try {
    ensureSetupReadyForExecution();
    setActivePage("executionPage");
  } catch (error) {
    log(`❌ ${error.message}`);
  }
};

document.getElementById("backPageBtn").onclick = () => {
  setActivePage("setupPage");
};

document.getElementById("networkSelect").addEventListener("change", () => {
  updateNetworkUi();
  stopProgramLogWatch();
});

document.getElementById("applyIdlBtn").onclick = () => {
  try {
    parseAndUseIdl();
    log("✅ IDL parsed and applied");
  } catch (error) {
    setIdlStatus(`IDL error: ${error.message}`);
    log(`❌ ${error.message}`);
  }
};

document
  .getElementById("idlInstructionSelect")
  .addEventListener("change", () => {
    const selected = getTextValue("idlInstructionSelect");
    if (!selected) {
      return;
    }

    try {
      applyInstructionFromIdl(selected);
      log(`✅ IDL instruction selected: ${selected}`);
    } catch (error) {
      log(`❌ ${error.message}`);
    }
  });

document.getElementById("connectBtn").onclick = async () => {
  try {
    wallet = window.solana;

    if (!wallet) {
      throw new Error(
        "Install Phantom Wallet or another injected Solana wallet",
      );
    }

    await wallet.connect();
    connection = new Connection(getRpcEndpoint(), "confirmed");

    updateWalletStatus(
      `Connected: ${wallet.publicKey.toString()} (${getSelectedNetwork()})`,
    );
    log(`Wallet: ${wallet.publicKey.toString()}`);
    log(`RPC: ${getRpcEndpoint()}`);
    scheduleRenderState();
  } catch (error) {
    log(`❌ ${error.message}`);
    console.error(error);
  }
};

document.getElementById("autoDiscriminatorBtn").onclick = async () => {
  try {
    const functionName = getTextValue("functionName");

    if (!functionName) {
      throw new Error("Enter a function name first");
    }

    const discriminator = await generateDiscriminator(functionName);
    setTextValue("discriminator", bytesToHex(discriminator));
    log(`✅ Discriminator generated for ${functionName}`);
    scheduleRenderState();
  } catch (error) {
    log(`❌ ${error.message}`);
    console.error(error);
  }
};

document.getElementById("addAccountBtn").onclick = () => {
  document.getElementById("accountsContainer").appendChild(createAccountRow());
  scheduleRenderState();
};

document.getElementById("addParamBtn").onclick = () => {
  document.getElementById("paramsContainer").appendChild(createParamRow());
  scheduleRenderState();
};

document.getElementById("addTrackedBtn").onclick = () => {
  document
    .getElementById("trackedContainer")
    .appendChild(createTrackedValueRow());
  scheduleRenderState();
};

document.getElementById("clearLogsBtn").onclick = clearLogs;

document.getElementById("startLogWatchBtn").onclick = () => {
  try {
    startProgramLogWatch();
  } catch (error) {
    appendProgramLog(`❌ ${error.message}`);
  }
};

document.getElementById("stopLogWatchBtn").onclick = stopProgramLogWatch;

document.getElementById("refreshLogsBtn").onclick = async () => {
  try {
    await pollProgramLogsOnce();
    setLogWatchStatus("Fetched latest logs once");
  } catch (error) {
    appendProgramLog(`❌ ${error.message}`);
  }
};

document.getElementById("clearProgramLogsBtn").onclick = () => {
  document.getElementById("programLogsView").textContent = "";
};

document.querySelectorAll(".tab-btn").forEach((button) => {
  button.addEventListener("click", () => {
    setActiveTab(button.dataset.tabTarget);
  });
});

document.getElementById("analyzeTxBtn").onclick = async () => {
  const signature = getTextValue("txSignatureInput");

  try {
    if (!signature) {
      throw new Error("Enter a transaction signature");
    }

    await analyzeTransaction(signature);
  } catch (error) {
    document.getElementById("txDebuggerView").textContent =
      `Debugger error: ${error.message}`;
  }
};

document.getElementById("analyzeLastTxBtn").onclick = async () => {
  try {
    if (!lastSentSignature) {
      throw new Error("No transaction sent yet");
    }

    document.getElementById("txSignatureInput").value = lastSentSignature;
    await analyzeTransaction(lastSentSignature);
  } catch (error) {
    document.getElementById("txDebuggerView").textContent =
      `Debugger error: ${error.message}`;
  }
};

document.getElementById("clearTxDebuggerBtn").onclick = () => {
  document.getElementById("txDebuggerView").textContent = "";
};

document.getElementById("sendBtn").onclick = async () => {
  try {
    if (isSending) {
      throw new Error("Transaction already in progress. Please wait.");
    }

    if (!wallet || !connection) {
      throw new Error("Connect your wallet first");
    }

    isSending = true;
    scheduleRenderState();

    const programId = getPublicKey("programId");
    const accounts = collectAccounts();
    const params = collectParams();
    const discriminator = await getDiscriminator();

    if (accounts.length === 0) {
      throw new Error("Add at least one account");
    }

    const keys = accounts.map((account) => ({
      pubkey: getPublicKeyFromValue(account.pubkey),
      isSigner: account.isSigner,
      isWritable: account.isWritable,
    }));

    const encodedParams = params.map((param) =>
      encodeParameter(param.type, param.value),
    );
    const data = concatBytes(discriminator, ...encodedParams);

    const transaction = new Transaction().add(
      new TransactionInstruction({
        programId,
        keys,
        data,
      }),
    );

    const { blockhash, lastValidBlockHeight } =
      await connection.getLatestBlockhash("confirmed");
    transaction.recentBlockhash = blockhash;
    transaction.feePayer = wallet.publicKey;

    log(`🚀 Sending instruction: ${getTextValue("functionName") || "unknown"}`);
    log(`Program: ${programId.toString()}`);
    log(`Accounts: ${keys.length}`);
    log(`Parameters: ${params.length}`);
    log(`Discriminator: ${bytesToHex(discriminator)}`);

    const signature = await sendTransactionWithFallback(transaction);
    lastSentSignature = signature;
    document.getElementById("txSignatureInput").value = signature;
    log(`✅ TX: ${signature}`);

    const confirmation = await connection.confirmTransaction(
      { signature, blockhash, lastValidBlockHeight },
      "confirmed",
    );

    if (confirmation.value.err) {
      throw new Error(
        `Transaction confirmed with error: ${JSON.stringify(confirmation.value.err)}`,
      );
    }

    log("✅ Confirmed");
    scheduleRenderState();
  } catch (error) {
    if (error && typeof error.getLogs === "function") {
      log(`❌ ${error.message}`);

      try {
        const logs = await error.getLogs(connection);
        if (logs && logs.length > 0) {
          log("🧾 Tx Logs:");
          log(logs.join("\n"));
        }
      } catch (logError) {
        log(`❌ Failed to fetch tx logs: ${logError.message}`);
      }
    } else {
      log(`❌ ${error.message}`);
      console.error(error);
    }
  } finally {
    isSending = false;
    scheduleRenderState();
  }
};

resetFormToOneRow();
updateNetworkUi();
setActivePage("setupPage");
setActiveTab("programLogsPanel");
setLogWatchStatus("Log watcher stopped");
scheduleRenderState();
