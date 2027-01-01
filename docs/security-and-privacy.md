# Security and privacy

## Network

| When | Where |
| --- | --- |
| Installing a feature | huggingface.co, github.com, files.pythonhosted.org and their download servers |
| Update check (off until you turn it on) | github.com |
| A web page in chat | the address shown |
| Browser Agent | nothing by itself; the browser opens the pages you allow |
| Craft Studio | the website you want examined |
| MCP servers with a web address | the address you entered |

Nothing else. No telemetry, no account. The local engines accept connections only from this computer; the language model also requires a random key that changes with every start.

## Protection

- The interface is sandboxed, has no access to Node.js and may load no foreign scripts. Every request to the main process is checked for its origin.
- The interface can only read files you picked or Cubix created.
- The agent asks before writing, before commands and before access outside the working folder. Deletions and commands always ask unless you allow them for the current chat.
- Texts from files, web pages and tools are marked as data for the model. A language model can still be misled: read what you approve.
- MCP programs and commands you approve run with your Windows permissions. There is no sandbox around them.
- Credentials are encrypted with Windows DPAPI.
- Skills and agents are plain text. The bundled scripts were checked and those with network or process access left out.
- Before every change through the UEFN connection Cubix asks the editor which project is open. If it is not the project of the chat, the change is refused. A permission for the session is only valid for the one editor tool it was given for.
- The Browser Agent, Craft Studio and the 3D Asset Studio have their own rules, see [Browser Agent](browser-agent.md), [Craft Studio](craft-studio.md) and [3D Asset Studio](3d-asset-studio.md).
- For the Verse check Cubix starts the Verse language server that UEFN has installed, on a temporary copy of the Verse files. It is not part of Cubix.

## Reporting a vulnerability

Please use the private vulnerability report on the Security tab of the GitHub repository, not a public issue.
