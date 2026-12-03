"""Resource metrics command, parsing and storage of metric samples."""

import math
import socket

from app.db.models.servers import MonitoredServer, ServerMetricsSample

# Network totals skip loopback and the virtual links of Docker, libvirt and Kubernetes:
# container traffic crosses a veth and a bridge before the physical NIC, so summing
# them would count it two or three times. The colon is split off first because large
# counters leave no space after the interface name.
METRICS_COMMAND = r"""set -eu
cpu_before=$(awk '/^cpu / { total=0; for (i=2; i<=9 && i<=NF; i++) total+=$i; print total, $5+$6 }' /proc/stat)
set -- $cpu_before
total_before=$1
idle_before=$2
sleep 1
cpu_after=$(awk '/^cpu / { total=0; for (i=2; i<=9 && i<=NF; i++) total+=$i; print total, $5+$6 }' /proc/stat)
set -- $cpu_after
total_after=$1
idle_after=$2
cpu_percent=$(awk -v t1="$total_before" -v i1="$idle_before" -v t2="$total_after" -v i2="$idle_after" 'BEGIN { delta=t2-t1; value=delta > 0 ? (1-(i2-i1)/delta)*100 : 0; if(value<0)value=0; if(value>100)value=100; printf "%.2f", value }')
memory=$(awk '/MemTotal:/ {total=$2} /MemAvailable:/ {available=$2} END {used=total-available; if(total>0) printf "%d %d %.2f", used*1024, total*1024, used/total*100; else exit 1}' /proc/meminfo)
disk=$(df -P -B1 / | awk 'NR==2 {gsub("%", "", $5); printf "%s %s %s", $3, $2, $5}')
load=$(awk '{print $1, $2, $3}' /proc/loadavg)
network=$(awk 'NR>2 {line=$0; sub(/:/, " ", line); split(line, f, " "); if(f[1] != "lo" && f[1] !~ /^(veth|docker|br-|virbr|vnet|cni|flannel|cali|vxlan|kube-|tunl|weave)/) {rx+=f[2]; tx+=f[10]}} END {printf "%.0f %.0f", rx, tx}' /proc/net/dev)
printf 'cpu %s\nmemory %s\ndisk %s\nload %s\nnetwork %s\n' "$cpu_percent" "$memory" "$disk" "$load" "$network""".strip() + '"'


def append_metrics_sample(
    database,
    server: MonitoredServer,
    collected_at,
    metrics,
    error_message: str = "",
    source: str = "scheduled",
) -> None:
    values = metrics or {}
    database.add(ServerMetricsSample(
        server_id=server.id,
        status="success" if metrics else "failed",
        source=source,
        error_message=error_message,
        cpu_percent=values.get("cpu_percent"),
        memory_used_bytes=values.get("memory_used_bytes"),
        memory_total_bytes=values.get("memory_total_bytes"),
        memory_percent=values.get("memory_percent"),
        disk_used_bytes=values.get("disk_used_bytes"),
        disk_total_bytes=values.get("disk_total_bytes"),
        disk_percent=values.get("disk_percent"),
        load_1m=values.get("load_1m"),
        load_5m=values.get("load_5m"),
        load_15m=values.get("load_15m"),
        network_rx_bytes_per_second=values.get("network_rx_bytes_per_second"),
        network_tx_bytes_per_second=values.get("network_tx_bytes_per_second"),
        network_rx_total_bytes=values.get("network_rx_total_bytes"),
        network_tx_total_bytes=values.get("network_tx_total_bytes"),
        collected_at=collected_at,
    ))


def parse_system_metrics(output: str) -> dict[str, int | float]:
    parsed: dict[str, list[str]] = {}
    for line in output.splitlines():
        fields = line.split()
        if fields and fields[0] in {"cpu", "memory", "disk", "load", "network"}:
            parsed[fields[0]] = fields[1:]
    if any(len(parsed.get(key, [])) != count for key, count in {"cpu": 1, "memory": 3, "disk": 3, "load": 3, "network": 2}.items()):
        raise ValueError("Remote metrics output was incomplete")
    try:
        cpu_percent = float(parsed["cpu"][0])
        memory_used, memory_total = (int(value) for value in parsed["memory"][:2])
        memory_percent = float(parsed["memory"][2])
        disk_used, disk_total = (int(value) for value in parsed["disk"][:2])
        disk_percent = float(parsed["disk"][2])
        load_1m, load_5m, load_15m = (float(value) for value in parsed["load"])
        network_rx_bytes, network_tx_bytes = (int(value) for value in parsed["network"])
    except (TypeError, ValueError) as error:
        raise ValueError("Remote metrics output was invalid") from error
    percentages = (cpu_percent, memory_percent, disk_percent)
    loads = (load_1m, load_5m, load_15m)
    if any(not math.isfinite(value) or value < 0 or value > 100 for value in percentages) or any(not math.isfinite(value) or value < 0 for value in loads) or memory_total <= 0 or not 0 <= memory_used <= memory_total or disk_total <= 0 or not 0 <= disk_used <= disk_total:
        raise ValueError("Remote metrics were outside the expected range")
    return {"cpu_percent": cpu_percent, "memory_used_bytes": memory_used, "memory_total_bytes": memory_total, "memory_percent": memory_percent, "disk_used_bytes": disk_used, "disk_total_bytes": disk_total, "disk_percent": disk_percent, "load_1m": load_1m, "load_5m": load_5m, "load_15m": load_15m, "network_rx_total_bytes": network_rx_bytes, "network_tx_total_bytes": network_tx_bytes}


def safe_metrics_error(error: Exception) -> str:
    if isinstance(error, (TimeoutError, socket.timeout)):
        return "Resource collection timed out on the server."
    return "The server did not return the expected Linux resource metrics."
