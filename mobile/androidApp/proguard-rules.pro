# Keep kotlinx.serialization serializers
-keepattributes *Annotation*, InnerClasses
-dontnote kotlinx.serialization.AnnotationsKt
-keepclassmembers class kotlinx.serialization.json.** {
    *** Companion;
}
-keepclasseswithmembers class kotlinx.serialization.json.** {
    kotlinx.serialization.KSerializer serializer(...);
}
-keep,includedescriptorclasses class dev.sargunv.horologia.shared.model.**$$serializer { *; }
-keepclassmembers class dev.sargunv.horologia.shared.model.** {
    *** Companion;
}
-keepclasseswithmembers class dev.sargunv.horologia.shared.model.** {
    kotlinx.serialization.KSerializer serializer(...);
}

# R8 full mode: keep no-arg constructors for Room / WorkManager reflective instantiation
-keep class * extends androidx.room.RoomDatabase {
    public <init>();
}
-keep class * extends androidx.work.InputMerger {
    public <init>();
}
-keep class * extends androidx.work.ListenableWorker {
    public <init>(android.content.Context, androidx.work.WorkerParameters);
}

# Keep Ktor ServiceLoader extensions under R8 full mode
-keep class * implements io.ktor.client.HttpClientEngineContainer {
    public <init>();
}
-keep class * implements io.ktor.serialization.kotlinx.json.KotlinxSerializationJsonExtensionProvider {
    public <init>();
}
