// swift-tools-version: 5.9
import PackageDescription

// Ajudante nativo do Ovseer para gravar a tela (ScreenCaptureKit) e exportar a gravação (AVFoundation).
// A captura é uma cópia do ajudante do ScreenRx, reduzida a tela, microfone e áudio do sistema.
let package = Package(
    name: "Recorder",
    platforms: [.macOS(.v14)],
    products: [.executable(name: "ovseer-record", targets: ["ovseer-record"])],
    targets: [
        // Lógica pura (relógio, geometria, telemetria, protocolo, câmera do zoom), sem frameworks de captura.
        .target(name: "RecorderCore"),
        .executableTarget(name: "ovseer-record", dependencies: ["RecorderCore"]),
        .testTarget(name: "RecorderCoreTests", dependencies: ["RecorderCore"]),
    ]
)
