import type { SourceFile } from './types'

export const files: SourceFile[] = [
  {
    path: 'site.yml',
    text: `---
- name: Web
  hosts: web
  vars:
    port: 80
    app_port: "{{ port }}"
  roles:
    - role: nginx
      tags: [web, proxy]
  tasks:
    - name: Check
      ansible.builtin.stat:
        path: /tmp
      register: port_check
      when: port_check.stat.exists and port is defined
    - name: Show
      ansible.builtin.debug:
        var: port_check.stat
    - name: Dynamic
      ansible.builtin.debug:
        msg: "{{ vars['port'] }} {{ hostvars[inventory_hostname].port }} {{ port | int + 1 }}"
    - name: Facts
      ansible.builtin.set_fact:
        port: 8080
        cacheable: true
      tags: web
    - name: Loop
      ansible.builtin.debug:
        msg: "{{ port }} {{ item.port }}"
      loop: "{{ ports }}"
      loop_control:
        loop_var: port
  handlers:
    - name: Restart nginx
      ansible.builtin.service:
        name: nginx
        state: restarted
      listen: web reload
`,
  },
  {
    path: 'roles/nginx/tasks/main.yml',
    text: `- name: Config
  ansible.builtin.template:
    src: nginx.conf.j2
    dest: /etc/nginx/nginx.conf
  notify:
    - Restart nginx
    - web reload
  tags: proxy
- name: Other
  ansible.builtin.debug:
    msg: "{{ port }}"
  notify: Restart nginx
`,
  },
  { path: 'roles/nginx/defaults/main.yml', text: 'port: 80\nother: 1\n' },
  {
    path: 'roles/nginx/handlers/main.yml',
    text: '- name: Reload nginx\n  ansible.builtin.service:\n    name: nginx\n    state: reloaded\n',
  },
  { path: 'group_vars/web.yml', text: 'port: 8000\nunrelated: "{{ port_check }}"\n' },
  {
    path: 'roles/nginx/templates/nginx.conf.j2',
    text: 'listen {{ port }};\n{% for port in ports %}{{ port }}{% endfor %}\n',
  },
  {
    path: 'inventory/hosts.ini',
    text: '[web]\nweb01 port=81\n[web:vars]\nport=82\n[web:children]\nport=1\n',
  },
]
