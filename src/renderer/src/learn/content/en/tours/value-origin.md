## One variable, several places

In the example project `greeting_name` is set in `inventory/group_vars/all.yml` (value "Welt") and in `inventory/host_vars/lokal.yml` (value "Playwerk"). Which one applies to the host `lokal`?

## The Variables view

Open the Variables area and look for `greeting_name`. The view lists every place where the name is defined.

## The rule: specific beats general

That is **precedence**: values for a single host (`host_vars`) override values for a group (`group_vars`), and `all` is the most general. So `lokal` gets "Playwerk". The Variables view marks the winning value.

## Check

Run `01-erstes-playbook.yml` and open `output/hallo.txt`: it says "Hallo Playwerk!" – the value from `host_vars`.
