"use client"

import { useState, useCallback, useRef, useEffect, createContext, useContext } from "react"

type DeviceType = "laptop" | "smartphone" | "printer"
type ConnectionType = "ethernet" | "wifi"
type AuthMethod = "PEAP" | "EAP-TLS" | "EAP-TTLS" | "MAB"
type ProtocolType = "RADIUS" | "DIAMETER"
type VLANType = "VLAN 10 (Corp)" | "VLAN 20 (IoT)" | "VLAN 30 (Invitados)"

interface Device {
  id: string
  name: string
  type: DeviceType
  mac: string
  user: string
  cert: string
  connection: ConnectionType
  method: AuthMethod
  status: "idle" | "authenticating" | "success" | "fail"
  ip: string | null
  assignedVlan: VLANType | null
}

interface LogEntry {
  id: string
  deviceName: string
  deviceType: DeviceType
  connection: ConnectionType
  method: AuthMethod
  message: string
  type: "info" | "success" | "error" | "warning"
  timestamp: Date
}

interface AAAAllowedEntry {
  id: string
  deviceId: string
  deviceName: string
  credentialType: "user" | "cert" | "mac"
  credentialValue: string
  vlan: VLANType
}

interface ConnectionState {
  deviceId: string
  stage: "toAuth" | "toServer" | "response" | "done"
  success?: boolean
  connection: ConnectionType
}

interface SimulatorContextType {
  devices: Device[]
  logs: LogEntry[]
  aaaDatabase: AAAAllowedEntry[]
  protocol: ProtocolType
  activeConnection: ConnectionState | null
  addDevice: (type: DeviceType) => void
  removeDevice: (id: string) => void
  updateDevice: (id: string, updates: Partial<Device>) => void
  registerInAAA: (deviceId: string, vlan: VLANType) => void
  unregisterFromAAA: (id: string) => void
  setProtocol: (p: ProtocolType) => void
  authenticate: (device: Device) => Promise<void>
  clearLogs: () => void
}

const SimulatorContext = createContext<SimulatorContextType | null>(null)

function useSimulator() {
  const ctx = useContext(SimulatorContext)
  if (!ctx) throw new Error("useSimulator must be used within SimulatorProvider")
  return ctx
}

function generateMAC(): string {
  const hex = () => Math.floor(Math.random() * 256).toString(16).padStart(2, "0").toUpperCase()
  return `${hex()}:${hex()}:${hex()}:${hex()}:${hex()}:${hex()}`
}

function generateUser(type: DeviceType, index: number): string {
  const prefixes = { laptop: "user", smartphone: "mobile", printer: "device" }
  return `${prefixes[type]}_${index.toString().padStart(3, "0")}`
}

function generateCert(type: DeviceType): string {
  return `Cert_${type.charAt(0).toUpperCase() + type.slice(1)}_RSA_2026`
}

function generateIP(vlan: VLANType): string {
  const subnet = vlan === "VLAN 10 (Corp)" ? "10.10" : vlan === "VLAN 20 (IoT)" ? "10.20" : "10.30"
  return `${subnet}.1.${Math.floor(Math.random() * 200) + 10}`
}

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export default function IEEE802Simulator() {
  const [devices, setDevices] = useState<Device[]>([])
  const [logs, setLogs] = useState<LogEntry[]>([])
  const [aaaDatabase, setAAADatabase] = useState<AAAAllowedEntry[]>([])
  const [protocol, setProtocol] = useState<ProtocolType>("RADIUS")
  const [activeConnection, setActiveConnection] = useState<ConnectionState | null>(null)

  const addLog = useCallback((
    deviceName: string,
    deviceType: DeviceType,
    connection: ConnectionType,
    method: AuthMethod,
    message: string,
    type: LogEntry["type"] = "info"
  ) => {
    setLogs((prev) => [...prev, {
      id: crypto.randomUUID(),
      deviceName,
      deviceType,
      connection,
      method,
      message,
      type,
      timestamp: new Date()
    }])
  }, [])

  const deviceCounterRef = useRef({ laptop: 0, smartphone: 0, printer: 0 })

  const addDevice = useCallback((type: DeviceType) => {
    deviceCounterRef.current[type] += 1
    const newCount = deviceCounterRef.current[type]
    const typeNames = { laptop: "Laptop", smartphone: "Smartphone", printer: "Impresora" }
    const name = `${typeNames[type]} ${newCount}`

    const newDevice: Device = {
      id: crypto.randomUUID(),
      name,
      type,
      mac: generateMAC(),
      user: generateUser(type, newCount),
      cert: generateCert(type),
      connection: type === "smartphone" ? "wifi" : "ethernet",
      method: type === "printer" ? "MAB" : "PEAP",
      status: "idle",
      ip: null,
      assignedVlan: null,
    }
    setDevices(d => [...d, newDevice])
  }, [])

  const removeDevice = useCallback((id: string) => {
    setDevices(prev => prev.filter(d => d.id !== id))
    setAAADatabase(prev => prev.filter(d => d.deviceId !== id))
  }, [])

  const updateDevice = useCallback((id: string, updates: Partial<Device>) => {
    setDevices(prev => prev.map(d => d.id === id ? { ...d, ...updates, status: "idle", ip: null, assignedVlan: null } : d))
    if (updates.method) {
      setAAADatabase(prev => prev.filter(d => d.deviceId !== id))
    }
  }, [])

  const registerInAAA = useCallback((deviceId: string, vlan: VLANType) => {
    const device = devices.find(d => d.id === deviceId)
    if (!device) return
    if (aaaDatabase.find(d => d.deviceId === deviceId)) return

    let credentialType: "user" | "cert" | "mac"
    let credentialValue: string

    switch (device.method) {
      case "PEAP":
      case "EAP-TTLS":
        credentialType = "user"
        credentialValue = device.user
        break
      case "EAP-TLS":
        credentialType = "cert"
        credentialValue = device.cert
        break
      case "MAB":
        credentialType = "mac"
        credentialValue = device.mac
        break
    }

    setAAADatabase(prev => [...prev, {
      id: crypto.randomUUID(),
      deviceId,
      deviceName: device.name,
      credentialType,
      credentialValue,
      vlan
    }])
  }, [devices, aaaDatabase])

  const unregisterFromAAA = useCallback((id: string) => {
    setAAADatabase(prev => prev.filter(d => d.id !== id))
  }, [])

  const authenticate = useCallback(async (device: Device) => {
    const target = device.connection === "ethernet" ? "Switch" : "WLC/AP"
    const protocolName = protocol === "RADIUS" ? "RADIUS (UDP 1812)" : "DIAMETER (TCP/SCTP 3868)"

    setDevices(prev => prev.map(d => d.id === device.id ? { ...d, status: "authenticating" } : d))
    setActiveConnection({ deviceId: device.id, stage: "toAuth", connection: device.connection })

    // Printer with EAP methods - always timeout
    if (device.type === "printer" && (device.method === "PEAP" || device.method === "EAP-TLS" || device.method === "EAP-TTLS")) {
      addLog(device.name, device.type, device.connection, device.method, 
        `EAPoL Start -> ${target}`, "info")
      await delay(1000)
      addLog(device.name, device.type, device.connection, device.method,
        `[Timeout] No hay respuesta EAPoL del dispositivo`, "warning")
      await delay(800)
      addLog(device.name, device.type, device.connection, device.method,
        `%DOT1X-5-FAIL: Puerto NO AUTORIZADO - Timeout: Dispositivo sin solicitante`, "error")
      
      setDevices(prev => prev.map(d => d.id === device.id ? { ...d, status: "fail", ip: null, assignedVlan: null } : d))
      setActiveConnection(null)
      return
    }

    // MAB specific flow
    if (device.method === "MAB") {
      addLog(device.name, device.type, device.connection, device.method,
        `[Timeout] No hay respuesta EAPoL`, "warning")
      await delay(600)
      addLog(device.name, device.type, device.connection, device.method,
        `Extrayendo MAC del puerto: ${device.mac}`, "info")
      await delay(400)
    } else if (device.method === "EAP-TLS") {
      addLog(device.name, device.type, device.connection, device.method,
        `EAPoL Start -> ${target}`, "info")
      await delay(500)
      addLog(device.name, device.type, device.connection, device.method,
        `Iniciando Handshake TLS con certificado: ${device.cert}`, "info")
      await delay(400)
    } else {
      // PEAP/TTLS
      addLog(device.name, device.type, device.connection, device.method,
        `EAPoL Start -> ${target}`, "info")
      await delay(500)
      addLog(device.name, device.type, device.connection, device.method,
        `Estableciendo Tunel Seguro TLS (${device.method})`, "info")
      await delay(400)
    }

    // Stage 2: Authenticator to Server
    setActiveConnection({ deviceId: device.id, stage: "toServer", connection: device.connection })

    if (protocol === "RADIUS") {
      addLog(device.name, device.type, device.connection, device.method,
        device.method === "MAB" 
          ? `Access-Request [MAB] MAC=${device.mac} via ${protocolName}`
          : `Access-Request [${device.method}] via ${protocolName}`,
        "info")
    } else {
      addLog(device.name, device.type, device.connection, device.method,
        device.method === "MAB"
          ? `DER (Diameter-EAP-Request) [MAB] MAC=${device.mac} via ${protocolName}`
          : `DER (Diameter-EAP-Request) [${device.method}] via ${protocolName}`,
        "info")
    }
    await delay(800)

    // Validate credentials
    const aaaEntry = aaaDatabase.find(d => d.deviceId === device.id)
    let isValid = false

    if (aaaEntry) {
      switch (device.method) {
        case "PEAP":
        case "EAP-TTLS":
          isValid = aaaEntry.credentialType === "user" && aaaEntry.credentialValue === device.user
          if (isValid) {
            addLog(device.name, device.type, device.connection, device.method,
              `Validacion MSCHAPv2 exitosa para ${device.user}`, "info")
          }
          break
        case "EAP-TLS":
          isValid = aaaEntry.credentialType === "cert" && aaaEntry.credentialValue === device.cert
          if (isValid) {
            addLog(device.name, device.type, device.connection, device.method,
              `Validacion PKI exitosa para certificado`, "info")
          }
          break
        case "MAB":
          isValid = aaaEntry.credentialType === "mac" && aaaEntry.credentialValue === device.mac
          break
      }
    }
    await delay(400)

    // Stage 3: Response
    setActiveConnection({ deviceId: device.id, stage: "response", success: isValid, connection: device.connection })
    await delay(600)

    if (isValid && aaaEntry) {
      if (protocol === "RADIUS") {
        addLog(device.name, device.type, device.connection, device.method,
          `Access-Accept`, "success")
      } else {
        addLog(device.name, device.type, device.connection, device.method,
          `DEA (Diameter-EAP-Answer) Result-Code=DIAMETER_SUCCESS`, "success")
      }
      await delay(300)
      addLog(device.name, device.type, device.connection, device.method,
        `%DOT1X-5-SUCCESS: Puerto AUTORIZADO - Asignado a ${aaaEntry.vlan}`, "success")
      setDevices(prev => prev.map(d => d.id === device.id ? { ...d, status: "success", ip: generateIP(aaaEntry.vlan), assignedVlan: aaaEntry.vlan } : d))
    } else {
      const reason = !aaaEntry 
        ? "No registrado en Lista Blanca" 
        : "Credencial no coincide con metodo actual"
      
      if (protocol === "RADIUS") {
        addLog(device.name, device.type, device.connection, device.method,
          `Access-Reject`, "error")
      } else {
        addLog(device.name, device.type, device.connection, device.method,
          `DEA (Diameter-EAP-Answer) Result-Code=DIAMETER_UNABLE_TO_COMPLY`, "error")
      }
      await delay(300)
      addLog(device.name, device.type, device.connection, device.method,
        `%DOT1X-5-FAIL: Puerto NO AUTORIZADO - ${reason}`, "error")
      setDevices(prev => prev.map(d => d.id === device.id ? { ...d, status: "fail", ip: null, assignedVlan: null } : d))
    }

    await delay(400)
    setActiveConnection(null)
  }, [protocol, aaaDatabase, addLog])

  const clearLogs = useCallback(() => setLogs([]), [])

  const contextValue: SimulatorContextType = {
    devices,
    logs,
    aaaDatabase,
    protocol,
    activeConnection,
    addDevice,
    removeDevice,
    updateDevice,
    registerInAAA,
    unregisterFromAAA,
    setProtocol,
    authenticate,
    clearLogs
  }

  return (
    <SimulatorContext.Provider value={contextValue}>
      <div className="min-h-screen bg-[#080810] text-gray-100 p-4 md:p-6">
        <header className="mb-6 text-center">
          <h1 className="text-2xl md:text-3xl font-bold text-white mb-1">
            Simulador de Control de Acceso{" "}
            <span className="text-cyan-400">IEEE 802.1X</span>
          </h1>
          <p className="text-gray-500 text-sm">Autenticacion de Red basada en puertos</p>
        </header>

        {/* Main Layout - 12 column grid */}
        <div className="grid grid-cols-12 gap-4 mb-4">
          {/* Column 1 - Supplicants (col-span-4) */}
          <div className="col-span-12 lg:col-span-4">
            <SupplicantPanel />
          </div>

          {/* Column 2 - Authenticators (col-span-3) */}
          <div className="col-span-12 lg:col-span-3">
            <AccessLayer />
          </div>

          {/* Column 3 - AAA Server (col-span-5) */}
          <div className="col-span-12 lg:col-span-5">
            <AAAServer />
          </div>
        </div>

        {/* Connection Lines Overlay */}
        <ConnectionLines />

        {/* Bottom - Console Logs */}
        <LogConsole />
      </div>
    </SimulatorContext.Provider>
  )
}

// ==================== SUPPLICANT PANEL ====================
function SupplicantPanel() {
  const { devices, addDevice } = useSimulator()

  return (
    <div className="bg-[#0c0c14] rounded-xl border border-gray-800/50 p-4 h-full">
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-lg font-semibold flex items-center gap-2">
          <MonitorIcon className="w-5 h-5 text-blue-400" />
          Solicitantes
        </h2>
        <div className="flex gap-1">
          <button
            onClick={() => addDevice("laptop")}
            className="flex items-center gap-1 px-2 py-1 bg-blue-600/20 hover:bg-blue-600/40 border border-blue-500/30 rounded text-xs font-medium transition-colors text-blue-300"
          >
            <LaptopIcon className="w-3 h-3" />
            <span className="hidden sm:inline">Laptop</span>
          </button>
          <button
            onClick={() => addDevice("smartphone")}
            className="flex items-center gap-1 px-2 py-1 bg-purple-600/20 hover:bg-purple-600/40 border border-purple-500/30 rounded text-xs font-medium transition-colors text-purple-300"
          >
            <PhoneIcon className="w-3 h-3" />
            <span className="hidden sm:inline">Movil</span>
          </button>
          <button
            onClick={() => addDevice("printer")}
            className="flex items-center gap-1 px-2 py-1 bg-amber-600/20 hover:bg-amber-600/40 border border-amber-500/30 rounded text-xs font-medium transition-colors text-amber-300"
          >
            <PrinterIcon className="w-3 h-3" />
            <span className="hidden sm:inline">Impr</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-[500px] overflow-y-auto pr-1">
        {devices.length === 0 ? (
          <div className="col-span-2 text-center py-12 text-gray-600">
            <MonitorIcon className="w-12 h-12 mx-auto mb-2 opacity-20" />
            <p className="text-xs">Anade un dispositivo</p>
          </div>
        ) : (
          devices.map((device) => (
            <SupplicantCard key={device.id} device={device} />
          ))
        )}
      </div>
    </div>
  )
}

// ==================== SUPPLICANT CARD ====================
function SupplicantCard({ device }: { device: Device }) {
  const { updateDevice, removeDevice, authenticate, activeConnection } = useSimulator()
  const isConnecting = activeConnection?.deviceId === device.id

  const borderColor =
    device.status === "success"
      ? "border-emerald-500/60 ring-2 ring-emerald-500/20"
      : device.status === "fail"
        ? "border-red-500/60 ring-2 ring-red-500/20"
        : device.status === "authenticating"
          ? "border-yellow-500/60 ring-2 ring-yellow-500/20 animate-pulse"
          : "border-gray-700/50"

  const DeviceIcon = device.type === "laptop" ? LaptopIcon : device.type === "smartphone" ? PhoneIcon : PrinterIcon
  const iconColor = device.type === "laptop" ? "text-blue-400" : device.type === "smartphone" ? "text-purple-400" : "text-amber-400"

  const getDisplayedCredential = () => {
    switch (device.method) {
      case "PEAP":
      case "EAP-TTLS":
        return { label: "Usuario", value: device.user }
      case "EAP-TLS":
        return { label: "Certificado", value: device.cert }
      case "MAB":
        return { label: "MAC", value: device.mac }
    }
  }

  const credential = getDisplayedCredential()

  return (
    <div className={`bg-[#12121c] rounded-lg p-2.5 border transition-all duration-300 ${borderColor} relative`}>
      <div className="flex items-center justify-between mb-1.5">
        <div className="flex items-center gap-1.5">
          <DeviceIcon className={`w-3.5 h-3.5 ${iconColor}`} />
          <span className="text-xs font-medium">{device.name}</span>
        </div>
        <button onClick={() => removeDevice(device.id)} className="text-gray-600 hover:text-red-400 transition-colors">
          <XIcon className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="text-xs text-gray-500 mb-2 bg-black/30 rounded p-1.5 space-y-0.5">
        <p>{credential.label}: <span className="text-cyan-400 font-mono text-[10px]">{credential.value}</span></p>
        {device.ip && (
          <p className="text-emerald-400">IP: {device.ip} <span className="text-gray-500">({device.assignedVlan})</span></p>
        )}
      </div>

      <div className="space-y-1.5">
        <div className="grid grid-cols-2 gap-1.5">
          <div>
            <label className="block text-[10px] text-gray-500 mb-0.5">Medio</label>
            <select
              value={device.connection}
              onChange={(e) => updateDevice(device.id, { connection: e.target.value as ConnectionType })}
              className="w-full bg-[#08080c] border border-gray-700/50 rounded px-1.5 py-1 text-[10px] text-gray-200 focus:outline-none focus:border-cyan-500/50"
            >
              <option value="ethernet">Cable</option>
              <option value="wifi">Wi-Fi</option>
            </select>
          </div>
          <div>
            <label className="block text-[10px] text-gray-500 mb-0.5">Metodo</label>
            <select
              value={device.method}
              onChange={(e) => updateDevice(device.id, { method: e.target.value as AuthMethod })}
              className="w-full bg-[#08080c] border border-gray-700/50 rounded px-1.5 py-1 text-[10px] text-gray-200 focus:outline-none focus:border-cyan-500/50"
            >
              <option value="PEAP">EAP-PEAP</option>
              <option value="EAP-TLS">EAP-TLS</option>
              <option value="EAP-TTLS">EAP-TTLS</option>
              <option value="MAB">MAC Bypass</option>
            </select>
          </div>
        </div>

        <button
          onClick={() => authenticate(device)}
          disabled={isConnecting}
          className={`w-full py-1 rounded font-medium text-[10px] transition-all flex items-center justify-center gap-1 ${
            isConnecting
              ? "bg-yellow-600/20 text-yellow-300 border border-yellow-500/30"
              : "bg-cyan-600 hover:bg-cyan-500 text-white"
          }`}
        >
          {isConnecting ? (
            <>
              <LoadingIcon className="w-2.5 h-2.5 animate-spin" />
              Autenticando...
            </>
          ) : (
            <>
              <PlugIcon className="w-2.5 h-2.5" />
              Conectar
            </>
          )}
        </button>
      </div>
    </div>
  )
}

// ==================== ACCESS LAYER ====================
function AccessLayer() {
  const { activeConnection, devices } = useSimulator()
  const activeDevice = activeConnection ? devices.find(d => d.id === activeConnection.deviceId) : null

  const isEthernetActive = activeDevice?.connection === "ethernet"
  const isWifiActive = activeDevice?.connection === "wifi"
  const isToServer = activeConnection?.stage === "toServer"
  const isResponse = activeConnection?.stage === "response"
  const isSuccess = activeConnection?.success

  return (
    <div className="bg-[#0c0c14] rounded-xl border border-gray-800/50 p-4 h-full">
      <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
        <NetworkIcon className="w-5 h-5 text-yellow-400" />
        Autenticadores
      </h2>

      <div className="flex flex-col justify-center gap-8 h-[calc(100%-3rem)]">
        {/* Switch */}
        <div className={`bg-[#12121c] rounded-lg p-4 border transition-all duration-300 relative ${
          isEthernetActive 
            ? isResponse 
              ? isSuccess 
                ? "border-emerald-500/60 ring-2 ring-emerald-500/30" 
                : "border-red-500/60 ring-2 ring-red-500/30"
              : "border-cyan-500/60 ring-2 ring-cyan-500/30"
            : "border-gray-700/50"
        }`}>
          {/* Connection line left (from supplicants) */}
          <div className={`absolute -left-4 top-1/2 -translate-y-1/2 flex items-center`}>
            <div className={`w-4 h-0.5 transition-all duration-300 ${
              isEthernetActive && activeConnection?.stage === "toAuth"
                ? "bg-cyan-400 shadow-[0_0_8px_rgba(34,211,238,0.8)]"
                : "bg-gray-700"
            }`}>
              {isEthernetActive && activeConnection?.stage === "toAuth" && (
                <div className="absolute right-0 top-1/2 -translate-y-1/2 w-1.5 h-1.5 rounded-full bg-cyan-400 animate-ping" />
              )}
            </div>
          </div>

          {/* Connection line right (to server) */}
          <div className={`absolute -right-4 top-1/2 -translate-y-1/2 flex items-center`}>
            <div className={`w-4 h-0.5 transition-all duration-300 ${
              isEthernetActive && (isToServer || isResponse)
                ? isResponse
                  ? isSuccess 
                    ? "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]" 
                    : "bg-red-400 shadow-[0_0_8px_rgba(248,113,113,0.8)]"
                  : "bg-yellow-400 shadow-[0_0_8px_rgba(250,204,21,0.8)]"
                : "bg-gray-700"
            }`}>
              {isEthernetActive && isToServer && (
                <div className="absolute left-0 top-1/2 -translate-y-1/2 w-1.5 h-1.5 rounded-full bg-yellow-400 animate-ping" />
              )}
            </div>
          </div>

          <SwitchIcon className={`w-10 h-10 mb-2 mx-auto transition-colors ${
            isEthernetActive 
              ? isResponse 
                ? isSuccess ? "text-emerald-400" : "text-red-400"
                : "text-cyan-400" 
              : "text-gray-500"
          }`} />
          <p className="font-medium text-sm text-center">Switch</p>
          <p className="text-xs text-gray-500 text-center">Capa 2 - Ethernet</p>
        </div>

        {/* WLC/AP */}
        <div className={`bg-[#12121c] rounded-lg p-4 border transition-all duration-300 relative ${
          isWifiActive 
            ? isResponse 
              ? isSuccess 
                ? "border-emerald-500/60 ring-2 ring-emerald-500/30" 
                : "border-red-500/60 ring-2 ring-red-500/30"
              : "border-purple-500/60 ring-2 ring-purple-500/30"
            : "border-gray-700/50"
        }`}>
          {/* Connection line left (from supplicants) */}
          <div className={`absolute -left-4 top-1/2 -translate-y-1/2 flex items-center`}>
            <div className={`w-4 h-0.5 transition-all duration-300 ${
              isWifiActive && activeConnection?.stage === "toAuth"
                ? "bg-purple-400 shadow-[0_0_8px_rgba(192,132,252,0.8)]"
                : "bg-gray-700"
            }`}>
              {isWifiActive && activeConnection?.stage === "toAuth" && (
                <div className="absolute right-0 top-1/2 -translate-y-1/2 w-1.5 h-1.5 rounded-full bg-purple-400 animate-ping" />
              )}
            </div>
          </div>

          {/* Connection line right (to server) */}
          <div className={`absolute -right-4 top-1/2 -translate-y-1/2 flex items-center`}>
            <div className={`w-4 h-0.5 transition-all duration-300 ${
              isWifiActive && (isToServer || isResponse)
                ? isResponse
                  ? isSuccess 
                    ? "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]" 
                    : "bg-red-400 shadow-[0_0_8px_rgba(248,113,113,0.8)]"
                  : "bg-yellow-400 shadow-[0_0_8px_rgba(250,204,21,0.8)]"
                : "bg-gray-700"
            }`}>
              {isWifiActive && isToServer && (
                <div className="absolute left-0 top-1/2 -translate-y-1/2 w-1.5 h-1.5 rounded-full bg-yellow-400 animate-ping" />
              )}
            </div>
          </div>

          <WifiIcon className={`w-10 h-10 mb-2 mx-auto transition-colors ${
            isWifiActive 
              ? isResponse 
                ? isSuccess ? "text-emerald-400" : "text-red-400"
                : "text-purple-400" 
              : "text-gray-500"
          }`} />
          <p className="font-medium text-sm text-center">WLC / Access Point</p>
          <p className="text-xs text-gray-500 text-center">Capa 2 - Wi-Fi</p>
        </div>
      </div>
    </div>
  )
}

// ==================== AAA SERVER ====================
function AAAServer() {
  const { devices, aaaDatabase, protocol, setProtocol, registerInAAA, unregisterFromAAA, activeConnection } = useSimulator()
  const [selectedDeviceId, setSelectedDeviceId] = useState("")
  const [selectedVlan, setSelectedVlan] = useState<VLANType>("VLAN 10 (Corp)")

  const unregisteredDevices = devices.filter(d => !aaaDatabase.find(a => a.deviceId === d.id))
  const isActive = activeConnection && (activeConnection.stage === "toServer" || activeConnection.stage === "response")
  const isResponse = activeConnection?.stage === "response"
  const isSuccess = activeConnection?.success

  const handleRegister = () => {
    if (selectedDeviceId) {
      registerInAAA(selectedDeviceId, selectedVlan)
      setSelectedDeviceId("")
    }
  }

  const getCredentialLabel = (type: "user" | "cert" | "mac") => {
    switch (type) {
      case "user": return "Usuario"
      case "cert": return "Cert"
      case "mac": return "MAC"
    }
  }

  return (
    <div className="bg-[#0c0c14] rounded-xl border border-gray-800/50 p-4 h-full flex flex-col">
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-lg font-semibold flex items-center gap-2">
          <ServerIcon className="w-5 h-5 text-emerald-400" />
          Servidor AAA
        </h2>
        <div className="flex items-center gap-1 bg-[#12121c] rounded-lg p-1 border border-gray-700/50">
          <button
            onClick={() => setProtocol("RADIUS")}
            className={`px-2 py-0.5 rounded text-xs font-medium transition-all ${
              protocol === "RADIUS"
                ? "bg-emerald-600 text-white"
                : "text-gray-400 hover:text-white"
            }`}
          >
            RADIUS
          </button>
          <button
            onClick={() => setProtocol("DIAMETER")}
            className={`px-2 py-0.5 rounded text-xs font-medium transition-all ${
              protocol === "DIAMETER"
                ? "bg-orange-600 text-white"
                : "text-gray-400 hover:text-white"
            }`}
          >
            DIAMETER
          </button>
        </div>
      </div>

      {/* Server Info */}
      <div className={`bg-[#12121c] rounded-lg p-3 border transition-all duration-300 mb-3 relative ${
        isActive 
          ? isResponse
            ? isSuccess
              ? "border-emerald-500/60 ring-2 ring-emerald-500/30"
              : "border-red-500/60 ring-2 ring-red-500/30"
            : "border-yellow-500/60 ring-2 ring-yellow-500/30"
          : "border-gray-700/50"
      }`}>
        {/* Connection line left (from authenticator) */}
        <div className={`absolute -left-4 top-1/2 -translate-y-1/2`}>
          <div className={`w-4 h-0.5 transition-all duration-300 ${
            isActive
              ? isResponse
                ? isSuccess
                  ? "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]"
                  : "bg-red-400 shadow-[0_0_8px_rgba(248,113,113,0.8)]"
                : "bg-yellow-400 shadow-[0_0_8px_rgba(250,204,21,0.8)]"
              : "bg-gray-700"
          }`}>
            {isActive && !isResponse && (
              <div className="absolute right-0 top-1/2 -translate-y-1/2 w-1.5 h-1.5 rounded-full bg-yellow-400 animate-ping" />
            )}
          </div>
        </div>

        <div className="flex items-center gap-3">
          <div className={`w-10 h-10 rounded-lg flex items-center justify-center ${
            protocol === "RADIUS" ? "bg-emerald-600/20" : "bg-orange-600/20"
          }`}>
            <ShieldIcon className={`w-6 h-6 ${protocol === "RADIUS" ? "text-emerald-400" : "text-orange-400"}`} />
          </div>
          <div>
            <p className="font-medium text-sm">{protocol === "RADIUS" ? "Servidor RADIUS" : "Servidor DIAMETER"}</p>
            <p className="text-xs text-gray-500">{protocol === "RADIUS" ? "UDP 1812/1813" : "TCP/SCTP 3868"}</p>
          </div>
        </div>
      </div>

      {/* Database / Whitelist */}
      <div className="bg-[#08080c] rounded-lg border border-gray-800/50 overflow-hidden flex-1 flex flex-col">
        <div className="bg-gray-800/30 px-3 py-2 border-b border-gray-700/50 flex items-center justify-between">
          <p className="text-sm font-medium flex items-center gap-2">
            <DatabaseIcon className="w-4 h-4 text-amber-400" />
            Lista Blanca (BD)
          </p>
          <span className="text-xs text-gray-500">{aaaDatabase.length} registros</span>
        </div>

        {/* Add device form */}
        <div className="p-2 border-b border-gray-800/50 space-y-2">
          <div className="flex gap-2">
            <select
              value={selectedDeviceId}
              onChange={(e) => setSelectedDeviceId(e.target.value)}
              className="flex-1 bg-[#12121c] border border-gray-700/50 rounded px-2 py-1.5 text-xs text-gray-200 focus:outline-none focus:border-cyan-500/50"
            >
              <option value="">Seleccionar dispositivo...</option>
              {unregisteredDevices.map(d => (
                <option key={d.id} value={d.id}>
                  {d.name} ({d.method === "MAB" ? d.mac : d.method === "EAP-TLS" ? d.cert : d.user})
                </option>
              ))}
            </select>
          </div>
          <div className="flex gap-2">
            <select
              value={selectedVlan}
              onChange={(e) => setSelectedVlan(e.target.value as VLANType)}
              className="flex-1 bg-[#12121c] border border-gray-700/50 rounded px-2 py-1.5 text-xs text-gray-200 focus:outline-none focus:border-cyan-500/50"
            >
              <option value="VLAN 10 (Corp)">VLAN 10 (Corp)</option>
              <option value="VLAN 20 (IoT)">VLAN 20 (IoT)</option>
              <option value="VLAN 30 (Invitados)">VLAN 30 (Invitados)</option>
            </select>
            <button
              onClick={handleRegister}
              disabled={!selectedDeviceId}
              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 disabled:bg-gray-700 disabled:text-gray-500 rounded text-xs font-medium transition-colors"
            >
              Registrar
            </button>
          </div>
        </div>

        {/* Whitelist entries */}
        <div className="flex-1 overflow-y-auto">
          {aaaDatabase.length === 0 ? (
            <div className="p-4 text-center text-gray-600 text-xs">
              Lista vacia - Registra dispositivos
            </div>
          ) : (
            <div className="divide-y divide-gray-800/50">
              {aaaDatabase.map(entry => (
                <div key={entry.id} className="px-2 py-1.5 flex items-center justify-between hover:bg-gray-800/20">
                  <div className="text-xs flex flex-col gap-0.5">
                    <div className="flex items-center gap-1.5">
                      <span className="text-cyan-300 font-medium">{entry.deviceName}</span>
                      <span className="px-1 py-0.5 rounded text-[10px] bg-gray-800 text-gray-400">
                        {getCredentialLabel(entry.credentialType)}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-gray-500 font-mono text-[10px]">{entry.credentialValue}</span>
                      <span className="px-1 py-0.5 rounded text-[10px] bg-emerald-900/50 text-emerald-300">
                        {entry.vlan}
                      </span>
                    </div>
                  </div>
                  <button
                    onClick={() => unregisterFromAAA(entry.id)}
                    className="text-gray-500 hover:text-red-400 transition-colors"
                  >
                    <XIcon className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

// ==================== CONNECTION LINES (SVG Overlay) ====================
function ConnectionLines() {
  const { activeConnection } = useSimulator()

  if (!activeConnection) return null

  const stage = activeConnection.stage
  const isSuccess = activeConnection.success

  return (
    <div className="hidden lg:block fixed inset-0 pointer-events-none z-50">
      {stage === "toAuth" && (
        <div 
          className={`absolute w-3 h-3 rounded-full ${
            activeConnection.connection === "ethernet" ? "bg-cyan-400" : "bg-purple-400"
          }`}
          style={{ 
            left: "35%", 
            top: "25%",
            animation: "ping 0.75s cubic-bezier(0, 0, 0.2, 1) infinite",
            boxShadow: activeConnection.connection === "ethernet" 
              ? "0 0 20px rgba(34, 211, 238, 0.8)" 
              : "0 0 20px rgba(192, 132, 252, 0.8)"
          }} 
        />
      )}
      {stage === "toServer" && (
        <div 
          className="absolute w-3 h-3 rounded-full bg-yellow-400"
          style={{ 
            left: "55%", 
            top: "25%",
            animation: "ping 0.75s cubic-bezier(0, 0, 0.2, 1) infinite",
            boxShadow: "0 0 20px rgba(250, 204, 21, 0.8)"
          }} 
        />
      )}
      {stage === "response" && (
        <div 
          className={`absolute w-3 h-3 rounded-full ${isSuccess ? "bg-emerald-400" : "bg-red-400"}`}
          style={{ 
            left: "45%", 
            top: "25%",
            animation: "ping 0.75s cubic-bezier(0, 0, 0.2, 1) infinite",
            boxShadow: isSuccess 
              ? "0 0 20px rgba(52, 211, 153, 0.8)" 
              : "0 0 20px rgba(248, 113, 113, 0.8)"
          }} 
        />
      )}
    </div>
  )
}

// ==================== LOG CONSOLE ====================
function LogConsole() {
  const { logs, protocol, clearLogs } = useSimulator()
  const logsEndRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    logsEndRef.current?.scrollIntoView({ behavior: "smooth" })
  }, [logs])

  const getMethodBadgeColor = (method: AuthMethod) => {
    switch (method) {
      case "PEAP": return "bg-orange-900/50 text-orange-200"
      case "EAP-TLS": return "bg-emerald-900/50 text-emerald-200"
      case "EAP-TTLS": return "bg-amber-900/50 text-amber-200"
      case "MAB": return "bg-gray-700 text-gray-300"
    }
  }

  const getConnectionBadgeColor = (connection: ConnectionType) => {
    return connection === "ethernet" 
      ? "bg-cyan-900/50 text-cyan-200" 
      : "bg-purple-900/50 text-purple-200"
  }

  return (
    <div className="bg-[#08080c] rounded-xl border border-gray-800/50 overflow-hidden">
      <div className="bg-gray-900/50 px-4 py-2 border-b border-gray-800/50 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <TerminalIcon className="w-4 h-4 text-emerald-400" />
          <span className="text-sm font-medium">Consola de Logs</span>
          <span className="text-xs text-gray-500 ml-2">
            {protocol === "RADIUS" ? "UDP 1812" : "TCP/SCTP 3868"}
          </span>
        </div>
        <button
          onClick={clearLogs}
          className="text-xs text-gray-500 hover:text-gray-300 transition-colors"
        >
          Limpiar
        </button>
      </div>
      <div className="h-48 overflow-y-auto p-3 font-mono text-xs bg-black/50">
        {logs.length === 0 ? (
          <p className="text-gray-600">{">"} Esperando actividad de red...</p>
        ) : (
          <div className="space-y-1">
            {logs.map((log) => (
              <div
                key={log.id}
                className={`p-1.5 rounded border-l-2 ${
                  log.type === "success"
                    ? "bg-emerald-950/30 border-emerald-500"
                    : log.type === "error"
                      ? "bg-red-950/30 border-red-500"
                      : log.type === "warning"
                        ? "bg-yellow-950/30 border-yellow-500"
                        : "bg-gray-900/50 border-gray-600"
                }`}
              >
                <div className="flex flex-wrap items-center gap-1 mb-0.5">
                  <span className="px-1 py-0.5 rounded text-[10px] font-medium bg-blue-900/50 text-blue-200">
                    {log.deviceName}
                  </span>
                  <span className={`px-1 py-0.5 rounded text-[10px] font-medium ${getConnectionBadgeColor(log.connection)}`}>
                    {log.connection === "ethernet" ? "Cable" : "Wi-Fi"}
                  </span>
                  <span className={`px-1 py-0.5 rounded text-[10px] font-medium ${getMethodBadgeColor(log.method)}`}>
                    {log.method}
                  </span>
                </div>
                <span className={`text-[11px] ${
                  log.type === "success" ? "text-emerald-400" 
                  : log.type === "error" ? "text-red-400"
                  : log.type === "warning" ? "text-yellow-400"
                  : "text-gray-300"
                }`}>
                  {log.message}
                </span>
              </div>
            ))}
            <div ref={logsEndRef} />
          </div>
        )}
      </div>
    </div>
  )
}

// ==================== ICONS ====================
function MonitorIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
    </svg>
  )
}

function LaptopIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 18h.01M7 21h10a2 2 0 002-2V5a2 2 0 00-2-2H7a2 2 0 00-2 2v14a2 2 0 002 2z" />
    </svg>
  )
}

function PhoneIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 18h.01M8 21h8a2 2 0 002-2V5a2 2 0 00-2-2H8a2 2 0 00-2 2v14a2 2 0 002 2z" />
    </svg>
  )
}

function PrinterIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" />
    </svg>
  )
}

function NetworkIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 3v2m6-2v2M9 19v2m6-2v2M5 9H3m2 6H3m18-6h-2m2 6h-2M7 19h10a2 2 0 002-2V7a2 2 0 00-2-2H7a2 2 0 00-2 2v10a2 2 0 002 2zM9 9h6v6H9V9z" />
    </svg>
  )
}

function SwitchIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <rect x="2" y="6" width="20" height="12" rx="2" strokeWidth={2} />
      <circle cx="6" cy="12" r="1.5" fill="currentColor" />
      <circle cx="10" cy="12" r="1.5" fill="currentColor" />
      <circle cx="14" cy="12" r="1.5" fill="currentColor" />
      <circle cx="18" cy="12" r="1.5" fill="currentColor" />
    </svg>
  )
}

function WifiIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8.111 16.404a5.5 5.5 0 017.778 0M12 20h.01m-7.08-7.071c3.904-3.905 10.236-3.905 14.14 0M1.394 9.393c5.857-5.857 15.355-5.857 21.213 0" />
    </svg>
  )
}

function ServerIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 12h14M5 12a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v4a2 2 0 01-2 2M5 12a2 2 0 00-2 2v4a2 2 0 002 2h14a2 2 0 002-2v-4a2 2 0 00-2-2m-2-4h.01M17 16h.01" />
    </svg>
  )
}

function ShieldIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
    </svg>
  )
}

function DatabaseIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 7v10c0 2.21 3.582 4 8 4s8-1.79 8-4V7M4 7c0 2.21 3.582 4 8 4s8-1.79 8-4M4 7c0-2.21 3.582-4 8-4s8 1.79 8 4m0 5c0 2.21-3.582 4-8 4s-8-1.79-8-4" />
    </svg>
  )
}

function TerminalIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 9l3 3-3 3m5 0h3M5 20h14a2 2 0 002-2V6a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
    </svg>
  )
}

function XIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
    </svg>
  )
}

function PlugIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
    </svg>
  )
}

function LoadingIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
    </svg>
  )
}
