import Foundation
#if canImport(Darwin)
import Darwin
#endif

/// Builds the meta a report carries from the running app.
public enum FeedbackMetaBuilder {
    /// Version and build from the bundle, the platform and OS version, the
    /// device model identifier, the locale, the process's uptime and an
    /// optional app-supplied route. `extra` values win over the defaults.
    public static func current(
        platform: String,
        route: String? = nil,
        bundle: Bundle = .main,
        extra: [String: String] = [:]
    ) -> FeedbackMeta {
        var values: [String: String] = [
            "platform": platform,
            "osVersion": osVersion(),
            "device": deviceModel(),
            "locale": Locale.current.identifier,
        ]
        if let version = bundle.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String { values["version"] = version }
        if let build = bundle.object(forInfoDictionaryKey: "CFBundleVersion") as? String { values["build"] = build }
        if let uptime = processUptime() { values["uptime"] = String(Int(uptime.rounded())) }
        if let route { values["route"] = route }
        return FeedbackMeta(values.merging(extra) { $1 })
    }

    static func osVersion() -> String {
        let v = ProcessInfo.processInfo.operatingSystemVersion
        return v.patchVersion > 0 ? "\(v.majorVersion).\(v.minorVersion).\(v.patchVersion)" : "\(v.majorVersion).\(v.minorVersion)"
    }

    /// The model identifier, such as `iPhone18,1` or `Mac16,10`. The simulator reports the
    /// model it simulates rather than the Mac's `arm64`.
    public static func deviceModel(environment: [String: String] = ProcessInfo.processInfo.environment) -> String {
        if let simulated = environment["SIMULATOR_MODEL_IDENTIFIER"], !simulated.isEmpty { return simulated }
        #if os(macOS)
        // A Mac's machine is only "arm64"; hw.model is the model, such as `Mac16,10`.
        var size = 0
        if sysctlbyname("hw.model", nil, &size, nil, 0) == 0, size > 1 {
            var model = [CChar](repeating: 0, count: size)
            if sysctlbyname("hw.model", &model, &size, nil, 0) == 0 {
                return String(decoding: model.prefix { $0 != 0 }.map { UInt8(bitPattern: $0) }, as: UTF8.self)
            }
        }
        #endif
        var info = utsname()
        uname(&info)
        return withUnsafeBytes(of: &info.machine) { raw in
            String(decoding: raw.prefix { $0 != 0 }, as: UTF8.self)
        }
    }

    /// Seconds since this process started, from the kernel's process table.
    static func processUptime() -> TimeInterval? {
        var info = kinfo_proc()
        var size = MemoryLayout<kinfo_proc>.stride
        var mib: [Int32] = [CTL_KERN, KERN_PROC, KERN_PROC_PID, getpid()]
        guard sysctl(&mib, u_int(mib.count), &info, &size, nil, 0) == 0 else { return nil }
        let start = info.kp_proc.p_starttime
        let started = TimeInterval(start.tv_sec) + TimeInterval(start.tv_usec) / 1_000_000
        return max(0, Date().timeIntervalSince1970 - started)
    }
}
