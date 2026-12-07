# Postsolify 🚀
### Postman for Solana

Postsolify is a browser-based developer tool for building, executing, monitoring, and debugging Solana program instructions through a unified interface.

Think of it as **Postman + Transaction Debugger + Program Observability for Solana.**

## ✨ Features

### 1. Project Setup
Configure your development environment before interacting with Solana programs.

- Connect your Solana wallet.
- Select the target network.
- Configure custom RPC endpoints.
- Specify the target program's public key.

### 2. Instruction Builder
Build and execute Solana program instructions without writing custom client-side scripts.

- Specify instruction names.
- Automatically generate instruction discriminators.
- Configure accounts and their required order.
- Define instruction parameters.
- Support type-aware parameter encoding.
- Import Anchor IDLs to automatically populate instruction details.

### 3. Transaction Execution & Logs
Execute instructions and inspect their execution.

- Submit transactions to the configured Solana network.
- View execution logs.
- Inspect transaction outputs.
- Manage and clear execution logs.

### 4. Program Observability
Monitor program activity without manually querying RPC endpoints.

- Subscribe to program logs and events.
- Monitor specific program addresses.
- Start and stop log monitoring.
- Refresh logs on demand.

### 5. Transaction Debugger
Investigate previously executed transactions.

- Analyze transactions using their signatures.
- Inspect the last transaction executed through Postsolify.
- Examine transaction-level execution details.

### 6. Tracked Values
Maintain a dedicated state panel for values you want to monitor while interacting with your programs.

## 🛠️ Technology Stack

| Technology | Purpose |
|---|---|
| JavaScript | Application development |
| Vite | Frontend tooling and build |
| Solana Web3.js | Solana RPC and transaction interactions |
| Anchor | Solana program and IDL integration |

## 🎯 Problem Statement

Interacting with Solana programs traditionally requires developers to write custom scripts for constructing instructions, encoding parameters, configuring accounts, submitting transactions, and inspecting execution logs.

Debugging and monitoring introduce additional complexity, often requiring separate scripts and RPC queries.

Postsolify brings these workflows together into one interface.

| Traditional Workflow | Postsolify |
|---|---|
| Write scripts to invoke instructions | Visual instruction builder |
| Manually calculate discriminators | Automatic discriminator generation |
| Configure instruction data manually | Type-aware parameter builder |
| Write scripts to monitor logs | Program log watcher |
| Query transaction signatures manually | Transaction debugger |
| Build custom debugging utilities | Centralized developer interface |

## 💡 Vision

Make Solana program development and debugging easier by providing developers with a unified environment to interact with, inspect, and monitor on-chain programs.

**Postsolify — Build, Execute, Monitor, Debug.**
