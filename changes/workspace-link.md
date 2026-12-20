---
changelog: platform
section: Added
---

- An agent's page has **Copy link to this agent**. The link opens that agent's workspace for anyone
  who is a member of it: it signs them in first when needed, offers one **Open** button when they
  are in another workspace (a link never switches a session by itself), and starts the home chat
  with the agent. A person who is not a member is told "That is not one of your current
  workspaces", whether or not the workspace exists. The home chat's `?agent=` without `version`
  now opens with that agent, by id or name, when the person can run it, and otherwise says the
  link's agent is not available here (#2570).
