# Connecting an AI assistant (MCP)

SchoolKick answers MCP at `POST /mcp` (Streamable HTTP, JSON replies, no event stream; `GET /mcp` returns 405, which clients accept).
Create a key in Integrations > API keys. Use a key preset with only the powers you want; `admin` can change anything, and writes ask for confirmation first.

| Client | Status |
|---|---|
| Claude Code | Tried against a real server (`claude -p --mcp-config`) |
| Claude Desktop | Config below; **not tried** |
| Cursor | Config below; **not tried** |

## Claude Code
```
claude mcp add --transport http schoolkick https://YOUR-SCHOOL/mcp --header "Authorization: Bearer sk_..."
```

## Claude Desktop (local command bridge)
`claude_desktop_config.json`:
```json
{ "mcpServers": { "schoolkick": {
  "command": "node",
  "args": ["/path/to/schoolkick/mcp/schoolkick-mcp.mjs"],
  "env": { "SCHOOLKICK_URL": "https://YOUR-SCHOOL", "SCHOOLKICK_API_KEY": "sk_..." } } } }
```

## Cursor
`.cursor/mcp.json` (remote, no bridge needed):
```json
{ "mcpServers": { "schoolkick": { "url": "https://YOUR-SCHOOL/mcp", "headers": { "Authorization": "Bearer sk_..." } } } }
```
If your Cursor version only starts local commands, use the Claude Desktop block above.

## Not built
OAuth sign-in for remote clients (a pasted key is used instead) and server-sent events (no client we know of needs them for these tools).
