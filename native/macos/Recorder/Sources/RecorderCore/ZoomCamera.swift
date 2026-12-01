// Câmera do zoom automático: o que aparece do quadro em cada instante da gravação.
// Mesma animação do ScreenRx (src/engine/zoom/zoomCamera.ts): entra e sai com suavização cúbica, e dois zooms
// colados fazem a câmera deslizar de um foco ao outro em vez de abrir e fechar.

/// Um zoom: intervalo em tempo da gravação, foco normalizado (0…1) e escala.
public struct ZoomRegion: Decodable, Equatable, Sendable {
    public let startMs: Double
    public let endMs: Double
    public let x: Double
    public let y: Double
    public let scale: Double

    public init(startMs: Double, endMs: Double, x: Double, y: Double, scale: Double) {
        self.startMs = startMs
        self.endMs = endMs
        self.x = x
        self.y = y
        self.scale = scale
    }
}

/// `scale` 1 é o quadro inteiro; `center` é o ponto normalizado no meio da vista.
public struct Camera: Equatable, Sendable {
    public let scale: Double
    public let centerX: Double
    public let centerY: Double

    public static let identity = Camera(scale: 1, centerX: 0.5, centerY: 0.5)
}

/// Parte do quadro de origem, em coordenadas normalizadas (origem no canto superior esquerdo).
public struct NormalizedRect: Equatable, Sendable {
    public let x: Double
    public let y: Double
    public let width: Double
    public let height: Double
}

public enum ZoomCamera {
    public static let zoomInDurationMs = 450.0
    public static let zoomOutDurationMs = 450.0
    /// Zooms mais próximos que isto são colados: a câmera desliza entre eles.
    public static let contiguousGapMs = 1.0

    public static func easeInOut(_ progress: Double) -> Double {
        let t = min(max(progress, 0), 1)
        if t < 0.5 { return 4 * t * t * t }
        let u = -2 * t + 2
        return 1 - u * u * u / 2
    }

    /// Mantém a vista dentro do quadro: perto de uma borda, o foco não fica no centro.
    private static func constrain(scale: Double, centerX: Double, centerY: Double) -> Camera {
        let s = max(scale, 1)
        let half = 0.5 / s
        return Camera(
            scale: s, centerX: min(max(centerX, half), 1 - half), centerY: min(max(centerY, half), 1 - half))
    }

    private static func settled(_ zoom: ZoomRegion) -> Camera {
        constrain(scale: zoom.scale, centerX: zoom.x, centerY: zoom.y)
    }

    private static func mix(_ from: Camera, _ to: Camera, _ progress: Double) -> Camera {
        constrain(
            scale: from.scale + (to.scale - from.scale) * progress,
            centerX: from.centerX + (to.centerX - from.centerX) * progress,
            centerY: from.centerY + (to.centerY - from.centerY) * progress)
    }

    /// A câmera em `timeMs` para zooms ordenados pelo início e sem sobreposição.
    public static func cameraAt(_ zooms: [ZoomRegion], timeMs: Double) -> Camera {
        guard let index = zooms.firstIndex(where: { timeMs >= $0.startMs && timeMs < $0.endMs }) else {
            return .identity
        }
        let zoom = zooms[index]
        let previous = index > 0 ? zooms[index - 1] : nil
        let next = index + 1 < zooms.count ? zooms[index + 1] : nil
        let arrivesFrom = previous.flatMap { zoom.startMs - $0.endMs <= contiguousGapMs ? $0 : nil }
        let leavesToNext = next.map { $0.startMs - zoom.endMs <= contiguousGapMs } ?? false

        // Um zoom curto divide o tempo entre chegar e sair.
        let length = zoom.endMs - zoom.startMs
        guard length > 0 else { return .identity }
        let inDuration = min(zoomInDurationMs, length / 2)
        let outDuration = min(zoomOutDurationMs, length / 2)

        let origin = arrivesFrom.map(settled) ?? .identity
        let arrived = mix(origin, settled(zoom), easeInOut((timeMs - zoom.startMs) / inDuration))
        if leavesToNext { return arrived }
        return mix(.identity, arrived, easeInOut((zoom.endMs - timeMs) / outDuration))
    }

    public static func visibleRect(_ camera: Camera) -> NormalizedRect {
        let size = 1 / camera.scale
        return NormalizedRect(
            x: camera.centerX - size / 2, y: camera.centerY - size / 2, width: size, height: size)
    }
}
