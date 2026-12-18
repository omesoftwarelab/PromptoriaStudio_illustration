"""Own only the foreground Tailscale Serve sessions started by this process."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import time
import re
import requests


def executable():
    exe = shutil.which('tailscale') or shutil.which('tailscale.exe')
    if not exe:
        candidate = Path(os.environ.get('ProgramFiles', r'C:\Program Files')) / 'Tailscale' / 'tailscale.exe'
        if candidate.is_file():
            exe = str(candidate)
    if not exe:
        raise RuntimeError('Tailscaleが見つかりません。')
    return exe


def query(*args):
    result = subprocess.run([executable(), *args], capture_output=True, text=True,
                            encoding='utf-8', errors='replace', timeout=10, check=True)
    return json.loads(result.stdout or '{}') or {}


def hostname():
    status = query('status', '--json')
    name = status.get('Self', {}).get('DNSName', '').rstrip('.').lower()
    if status.get('BackendState') != 'Running' or not re.fullmatch(r'[a-z0-9.-]+\.ts\.net', name):
        raise RuntimeError('TailscaleのMagicDNS接続先を取得できません。')
    return name


def occupied(config, port):
    if str(port) in (config.get('TCP') or {}):
        return True
    for field in ('Web', 'AllowFunnel'):
        if any(key.endswith(':' + str(port)) for key in (config.get(field) or {})):
            return True
    return any(occupied(child, port) for child in (config.get('Foreground') or {}).values())


def attach_windows_job(process):
    if os.name != 'nt':
        return
    import ctypes as c
    from ctypes import wintypes as w

    class Basic(c.Structure):
        _fields_ = [('PerProcessUserTimeLimit', c.c_longlong), ('PerJobUserTimeLimit', c.c_longlong),
                    ('LimitFlags', w.DWORD), ('MinimumWorkingSetSize', c.c_size_t),
                    ('MaximumWorkingSetSize', c.c_size_t), ('ActiveProcessLimit', w.DWORD),
                    ('Affinity', c.c_size_t), ('PriorityClass', w.DWORD), ('SchedulingClass', w.DWORD)]

    class IO(c.Structure):
        _fields_ = [(name, c.c_ulonglong) for name in ('ReadOperationCount', 'WriteOperationCount',
                    'OtherOperationCount', 'ReadTransferCount', 'WriteTransferCount', 'OtherTransferCount')]

    class Extended(c.Structure):
        _fields_ = [('BasicLimitInformation', Basic), ('IoInfo', IO),
                    ('ProcessMemoryLimit', c.c_size_t), ('JobMemoryLimit', c.c_size_t),
                    ('PeakProcessMemoryUsed', c.c_size_t), ('PeakJobMemoryUsed', c.c_size_t)]

    kernel = c.WinDLL('kernel32', use_last_error=True)
    kernel.CreateJobObjectW.argtypes = [c.c_void_p, w.LPCWSTR]
    kernel.CreateJobObjectW.restype = w.HANDLE
    kernel.SetInformationJobObject.argtypes = [w.HANDLE, c.c_int, c.c_void_p, w.DWORD]
    kernel.SetInformationJobObject.restype = w.BOOL
    kernel.AssignProcessToJobObject.argtypes = [w.HANDLE, w.HANDLE]
    kernel.AssignProcessToJobObject.restype = w.BOOL
    kernel.CloseHandle.argtypes = [w.HANDLE]
    kernel.CloseHandle.restype = w.BOOL
    job = kernel.CreateJobObjectW(None, None)
    if not job:
        raise c.WinError(c.get_last_error())
    limits = Extended()
    limits.BasicLimitInformation.LimitFlags = 0x2000  # KILL_ON_JOB_CLOSE
    if not kernel.SetInformationJobObject(job, 9, c.byref(limits), c.sizeof(limits)) or not kernel.AssignProcessToJobObject(job, int(process._handle)):
        error = c.WinError(c.get_last_error())
        kernel.CloseHandle(job)
        raise error
    process.serve_job = (kernel, job)


def matches(config, host, port, backend):
    key = f'{host}:{port}'
    tcp = (config.get('TCP') or {}).get(str(port), {})
    handlers = (config.get('Web') or {}).get(key, {}).get('Handlers', {})
    if tcp.get('HTTPS') is True and handlers == {'/': {'Proxy': backend}} and not (config.get('AllowFunnel') or {}).get(key):
        return True
    return any(matches(child, host, port, backend) for child in (config.get('Foreground') or {}).values())


def stop(process):
    if process.poll() is None:
        process.terminate()
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait(timeout=5)
    if hasattr(process, "serve_job"):
        kernel, job = process.serve_job
        kernel.CloseHandle(job)
        del process.serve_job


def start(host, port, backend, path):
    if occupied(query('serve', 'status', '--json'), port):
        raise RuntimeError(f'Tailscale Serveポート {port} は使用中です。')
    url = f'https://{host}' + (f':{port}' if port != 443 else '')
    # Foreground sessions are removed by Tailscale when their CLI connection closes.
    # Never reset or overwrite persistent Serve/Funnel settings.
    process = subprocess.Popen([executable(), 'serve', f'--https={port}', backend],
                               stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                               stderr=subprocess.DEVNULL,
                               creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
    try:
        attach_windows_job(process)
        deadline = time.monotonic() + 25
        with requests.Session() as session:
            session.trust_env = False
            while time.monotonic() < deadline:
                if process.poll() is not None:
                    raise RuntimeError('Tailscale Serveを開始できません。MagicDNSとHTTPS証明書設定を確認してください。')
                try:
                    response = session.get(url + path, timeout=3, allow_redirects=False)
                    if response.status_code == 401 and process.poll() is None and matches(query('serve', 'status', '--json'), host, port, backend):
                        return process, url
                except requests.RequestException:
                    pass
                time.sleep(0.5)
        raise RuntimeError('Tailscale ServeのHTTPS接続を確認できません。')
    except BaseException:
        stop(process)
        raise
