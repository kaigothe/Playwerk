# Test project: edge cases of variable precedence

Used by `test/integration/precedence.test.ts`, which compares the static analysis with what
`ansible-inventory --host` reports. Do not tidy the oddities away: each one is a case.

| Case | Where |
| --- | --- |
| a variable at every level | `shared` (inventory file group all, web; group_vars all, web; host in file; host_vars; playbook group_vars/all, host_vars) |
| groups at the same depth: alphabetical, later wins | `winner_check` (web, app, zeta) |
| `ansible_group_priority` between siblings | `prio_check` (`prio_low` 5, `prio_high` 20) |
| a group inside a group beats its parent | `depth_check` (`parent_group`, `deep_child`) |
| a host in two groups | `web-1` (web and app), `web-2` (web and zeta) |
