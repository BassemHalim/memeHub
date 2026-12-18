package config

import (
	"fmt"
	"os"
	"strings"

	"github.com/fsnotify/fsnotify"
	"github.com/spf13/viper"
	"google.golang.org/grpc/credentials"
)

type Config struct {
	WhitelistedDomains []string `json:"whitelisted_domains"`
	ApplicationDomains []string `json:"application_domains"`
	MaxUploadSize      int64    `json:"max_upload_size"`
	Port               int32    `json:"port"`
	TokenRate          int32    `json:"rate_limit"`
	BurstRate          int32    `json:"burst_rate"`
	LogLevel           int8     `json:"log_level"`
	Credentials        credentials.TransportCredentials

	PublicBaseURL          string   `json:"public_base_url"`
	GoogleAnalyticsTag     string   `json:"google_analytics_tag"`
	FeedbackFormURL        string   `json:"feedback_form_url"`
	AppEnv                 string   `json:"app_env"`
	ImgproxyURL            string   `json:"imgproxy_url"`
	ImgproxyPathPrefix     string   `json:"imgproxy_path_prefix"`
	ImgproxyKey            string   `json:"imgproxy_key"`
	ImgproxySalt           string   `json:"imgproxy_salt"`
	ImgproxyAllowedSources []string `json:"imgproxy_allowed_sources"`
}

func NewConfig() (*Config, error) {
	var conf = loadViperConfig()
	conf.PrintConfig()
	viper.OnConfigChange(func(e fsnotify.Event) {

		fmt.Println("Config file changed:", e.Name)
		conf = loadViperConfig()
		conf.PrintConfig()

	})
	viper.WatchConfig()
	return conf, nil
}

func (c *Config) PrintConfig() {
	fmt.Println("--------------------Config--------------------")
	fmt.Printf("Whitelisted Domains:  %v\n", c.WhitelistedDomains)
	fmt.Printf("Application Domains:  %v\n", c.ApplicationDomains)
	fmt.Printf("Max Upload Size:      %d\n", c.MaxUploadSize)
	fmt.Printf("Port:                 %d\n", c.Port)
	fmt.Printf("Token Rate:           %d\n", c.TokenRate)
	fmt.Printf("Burst Rate:           %d\n", c.BurstRate)
	fmt.Printf("Log Level:            %d\n", c.LogLevel)
	fmt.Printf("Public Base URL:      %s\n", c.PublicBaseURL)
	fmt.Printf("App Env:              %s\n", c.AppEnv)
	fmt.Printf("Imgproxy URL:         %s\n", c.ImgproxyURL)
	fmt.Printf("Imgproxy Path Prefix: %s\n", c.ImgproxyPathPrefix)
	fmt.Printf("Imgproxy Sources:     %v\n", c.ImgproxyAllowedSources)
	fmt.Println("---------------------------------------------")
}

func envOrViper(envKey, viperKey, defaultValue string) string {
	if value := strings.TrimSpace(os.Getenv(envKey)); value != "" {
		return value
	}
	if value := strings.TrimSpace(viper.GetString(viperKey)); value != "" {
		return value
	}
	return defaultValue
}

func splitCSV(value string) []string {
	var out []string
	for _, part := range strings.Split(value, ",") {
		part = strings.TrimSpace(part)
		if part != "" {
			out = append(out, part)
		}
	}
	return out
}

func allowedSources() []string {
	if raw := strings.TrimSpace(os.Getenv("IMGPROXY_ALLOWED_SOURCES")); raw != "" {
		return splitCSV(raw)
	}
	if values := viper.GetStringSlice("imgproxy_allowed_sources"); len(values) > 0 {
		return values
	}
	return []string{"https://imgs.qasrelmemez.com/imgs/", "https://qasrelmemez.com/imgs/"}
}

func loadViperConfig() *Config {
	viper.SetConfigFile("config.yaml")
	viper.SetConfigType("yaml")
	err := viper.ReadInConfig()
	if err != nil {
		panic(fmt.Errorf("fatal error config file: %w", err))
	}
	viper.SetDefault("max_upload_size", 2000000) // 2 MB
	viper.SetDefault("port", 8080)
	viper.SetDefault("rate_limit", 100)
	viper.SetDefault("burst_rate", 10)
	viper.SetDefault("log_level", 1)
	viper.SetDefault("whitelisted_domains", []string{"gstatic.com"})
	viper.SetDefault("application_domains", []string{"localhost", "qasrelmemez.com"})
	viper.SetDefault("public_base_url", "https://qasrelmemez.com")
	viper.SetDefault("app_env", "production")
	viper.SetDefault("imgproxy_url", "http://imgproxy:8080")
	viper.SetDefault("imgproxy_path_prefix", "/_img")
	cfg := Config{
		WhitelistedDomains:     viper.GetStringSlice("whitelisted_domains"),
		ApplicationDomains:     viper.GetStringSlice("application_domains"),
		MaxUploadSize:          viper.GetInt64("max_upload_size"),
		Port:                   int32(viper.GetInt("port")),
		TokenRate:              int32(viper.GetInt("rate_limit")),
		BurstRate:              int32(viper.GetInt("burst_rate")),
		LogLevel:               int8(viper.GetInt("log_level")),
		PublicBaseURL:          envOrViper("PUBLIC_BASE_URL", "public_base_url", "https://qasrelmemez.com"),
		GoogleAnalyticsTag:     envOrViper("GOOGLE_ANALYTICS_TAG", "google_analytics_tag", ""),
		FeedbackFormURL:        envOrViper("FEEDBACK_FORM_URL", "feedback_form_url", ""),
		AppEnv:                 envOrViper("APP_ENV", "app_env", "production"),
		ImgproxyURL:            envOrViper("IMGPROXY_URL", "imgproxy_url", "http://imgproxy:8080"),
		ImgproxyPathPrefix:     envOrViper("IMGPROXY_PATH_PREFIX", "imgproxy_path_prefix", "/_img"),
		ImgproxyKey:            envOrViper("IMGPROXY_KEY", "imgproxy_key", ""),
		ImgproxySalt:           envOrViper("IMGPROXY_SALT", "imgproxy_salt", ""),
		ImgproxyAllowedSources: allowedSources(),
	}

	return &cfg
}
