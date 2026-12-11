## Open the example project

For learning there is a small project that only runs on this computer and changes nothing outside its folder. Click "Open example project": Playwerk puts a copy in your documents and opens it.

## The inventory: who do we manage?

Ansible needs a list of the machines it manages – the **inventory**. It holds one host here: `lokal`, your own computer. The Inventory area shows it and its group `beispiel`.

## Read the playbook

Open `01-erstes-playbook.yml`. A **play** picks hosts (`hosts: beispiel`) and lists **tasks**. The first creates a folder, the second writes a file with a greeting. Note `{{ greeting_name }}`: that is a variable.

## Check first, then run

In the Run area choose the playbook and start in **check mode**. Ansible reports what it would do – and changes nothing. This is the safe first step before you run anything for real.

## Run it

Now start the real run. For each task and host you see the result: "changed" means something was changed. Afterwards `output/hallo.txt` is in the project.

## Once more: idempotent

Run the playbook a second time. Now everything says "ok" instead of "changed": the state is already reached, Ansible does nothing twice. That is called **idempotent** – and it is why playbooks can be repeated safely.
