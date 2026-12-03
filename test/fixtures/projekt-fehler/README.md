# Test project with deliberate mistakes

Used by the tests of the checks (ansible-lint and the syntax check). Do not fix the mistakes.

| File | What is wrong |
| --- | --- |
| `playbooks/lint-fehler.yml` | play without a name, task names in lower case, short module names, octal mode written as a number, `shell` where `command` would do |
| `playbooks/syntax-fehler.yml` | a task with two actions (`bogus_key` next to the module); `ansible-playbook --syntax-check` refuses it |
| `playbooks/sauber.yml` | nothing: lint and syntax check pass |
