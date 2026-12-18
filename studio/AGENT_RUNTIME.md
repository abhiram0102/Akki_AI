# AKKI agent runtime 1.2

## Start a mission

Choose Ask AI → Build in Workspace or Repository. The project in that view defines the scope. Open Settings to review Profile, disable any unnecessary tools, and save the version. Pin project constraints under Memory. Set one outcome in Mission and specify observable acceptance criteria. Start sends a request to the paired Qwen4 35B Q8_0 service.

Each project has one active profile and an archive of its revisions. Restore into editor copies a historical revision. Save version creates a new revision without modifying any old run. The first mission creates v1 if necessary. Editing profile form fields alone does not activate changes.

## From idea to reviewed code

Describe the outcome, constraints and acceptance examples in Build. Enable automatic drafts to authorize staged changes and isolated execution for this run. Repository supports nested files. Workspace accepts a limited set of root filenames. The original editor remains unchanged until Apply reviewed files. Inspect the combined diff and action log, then save a revision or export the project. Earlier profiles retain their tool permissions until you enable new capabilities.

Qwen chooses whether to ask a question, record a design, look up public information, create or patch files, execute a script or run tests. A design records assumptions, alternatives, a choice and checks. It is a proposal. Verify numbers with code and measured results. Public lookups on the private server require approval of every query and provide metadata or excerpts. A paper title or community question alone cannot establish a technical conclusion.

After edits, automatic runs need a passing check against the latest draft and a citation to that check. Any failed check must pass again with the same tool, path and input after the last change. These controls do not ensure full coverage or prevent weak generated tests. Review assertions and changes to existing tests. Interrupted runs and exhausted budgets can leave incomplete drafts.

## Decision cycle

The browser compiles a LangGraph StateGraph. Its conditional router checks the saved call count before each decision. Qwen selects an action, then the action node validates and records the observation. The router loops only while the run is working and within budget. Approval, a question, a report or an exhausted budget end the invocation. Resume continues from the saved IndexedDB run. Rerun starts with a fresh ID, the current draft and latest saved profile. Prior approvals never carry over.


The browser owns the controller in agent.mjs. Qwen is the action selector. The controller sends the following context for each call.

- Goal, selected path at launch, source count, pinned profile, criteria and notes.
- Current plan, remaining model budget and the last nine observations, each shortened for model context.
- Descriptions of enabled tools. The runner validates the chosen tool independently of the prompt.

Qwen returns a JSON decision with a revised plan, a short action purpose, one tool name and named arguments. Plans are descriptive and can change after observations. There is no predefined chain of search, read, change or test. Action summaries explain the decision at the level useful for review. The system does not collect private chain-of-thought.

The runtime reserves a call before inference, checks the model identity, validates the response, performs an allowed read or suspends for approval, and checkpoints the result. Invalid decisions consume a call and become rejection events. It never falls back to Gemma for these missions. The project fingerprint covers the paths and content of eligible text files. A resumed or approved run must match that fingerprint. A changed project requires a new mission.

## State and recovery

| State | Meaning | Next action |
| --- | --- | --- |
| Ready | Goal and version saved | Start inference |
| Running | Qwen request or tool processing | Pause, wait for an event or approve a request |
| Needs input | The model asked for clarification | Provide feedback, then Resume |
| Approval | An edit or execution is pending | Inspect the exact proposal, then approve or decline |
| Paused | Browser stopped waiting, or a request failed | Check the latest event, then Resume |
| Interrupted | Reload during processing or execution without a recorded outcome | Inspect the draft and logs before resuming |
| Budget reached | No calls remain | Start another mission with a revised scope |
| For review | Qwen supplied a report referencing actual observation IDs | Review claims against the evidence, or send corrective feedback |

Pause aborts the browser request. It cannot guarantee termination of already dispatched GPU or sandbox work. Reload never automatically retries execution. Approving on the last model call can leave a real tool result without a follow-up report. The budget is 1–24 calls, default 16. Limits bound cost but do not guarantee convergence.

## Tools and evidence

| Tool | Inputs | Capability and limits |
| --- | --- | --- |
| design | assumptions, alternatives, choice, verification | Inspectable proposal |
| create | path, content | New text files in automatic drafts |
| research | provider, query | Approved searches on Crossref, Stack Overflow or PyPI |
| list | query | Up to 100 paths with a case-insensitive substring |
| search | query | Up to 22 literal line hits across eligible sources |
| read | path, line | Up to 60 numbered lines, starting at a one-based line |
| symbols | path | Local declarations from Studio parsers |
| references | path | Parsed cross-file imports and call references, subject to parser coverage |
| patch | path, before, after | Reviewable edit to one existing text file with a unique match |
| run | path, input | Approved sandbox script run with JSON stdin |
| pytest | optional path | Sandbox test discovery at the root or one Python test file |

In manual mode a patch requires a prior read, a single exact match, developer review and a fresh read after application. The editor draft changes only when approved. Save a project revision or graph separately to retain the code. Run history records the approved before and after fragments. A second proposal is a new decision and needs separate approval. A nonzero process exit is recorded as failure. A passing run only establishes what that run exercised.

A report must cite one or more existing evidence events. Reference checks establish the existence of the observation, not the truth of every sentence. The plan and report remain model-generated. Inspect the action history for source locations and measured results.

## Storage and privacy

AgentLab.jsx controls the modal and the approval boundary. agentStore.mjs uses IndexedDB, keyed by signed-in account and project scope. Optimistic revision checks reject an outdated write from another tab. A mission snapshots its profile, budget, pinned notes, fingerprint and event stream. It does not snapshot the entire repository. Memory is explicit. Removing a pinned note affects future missions only. History can contain private source fragments and sandbox output. Browser storage is local, unencrypted and subject to quota or clearing. It is not a cross-device account backup.

The source filter excludes binary files and some common sensitive paths. It cannot detect every embedded secret. Inspect the project before use. Source excerpts can go to the paired GPU. Sandbox requests include all eligible text files, which can omit required assets. Runtime tool selection does not grant arbitrary browser, terminal, network, production database or deployment access.

## Verification

Run npm test and node python-test.mjs from studio. Build with node native.mjs. Shared hosting uses the signed-in Studio session and its existing protected studio-model and python-studio routes. The standalone distribution requires separate integration. No background daemon resumes a closed mission.

## Private machine

Run the AKKI stack and build Studio first. In PowerShell run `./studio/start-private.ps1 -Owner $username` with the paired local account name. Open http://127.0.0.1:8787/studio/index.html. Stop and restart with `docker stop studio-private` and `docker start studio-private`. This mode trusts local processes and the Docker network. Keep it on a private single-user machine. Anyone with local access can use the selected owner's Studio revisions, GPU and execution worker. Never publish this port externally. Browser storage belongs to this origin and does not migrate from localhost.

## Graph context, permissions and specialists

Enable graph in Settings. Python graph requests take a project-relative path and qualified function name. The graph is rebuilt from the current draft and traversed in both directions up to three hops. Path strings are interned. Node rows record path index, symbol, definition line, parent index and relation from parent. A shortened function marks the omitted middle. Static analysis cannot establish runtime order or resolve every dynamic call. The latest observation, latest feedback, graph, test result and specialist findings compete for a 4,600-character observation budget. The full audit trail remains in local storage. The character counter measures requests before tokenization.

Inspection only blocks create and patch at dispatch, including when automatic sandbox checks are allowed. Select it explicitly because natural language detection is incomplete. The architect, reviewer and tester each have their own child goal, observations and last four completed reports per project. They share the parent call budget. Only the tester can execute approved automatic checks. Browser navigation requires approval. Run docker compose -f studio/reader.yml up -d --build after building the interactive-browser image. This isolated Chromium service supports public HTTPS reading, page search, offsets and link navigation. No account sign-in or form submission is provided.

Stage runs static deployments on loopback using the local frontend image. From the AKKI root run ./studio/stage.ps1 deploy -Replicas 2 then ./studio/stage.ps1 scale -Replicas 3. Use rollback to restore the previous snapshot and stop to bring down staging. Use a dedicated clean build folder with no private files. The Stage panel probes the gateway and provides commands. It does not grant the browser or model Docker access.
