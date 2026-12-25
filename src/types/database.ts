// Hand-written to match supabase/migrations/0001_schema.sql exactly.
// If the schema changes, update this file (and, once you have the
// Supabase CLI linked, you can instead generate it with
// `supabase gen types typescript --linked > src/types/database.ts`).
//
// Shape (Tables/Views/Functions/Enums/CompositeTypes + per-table
// Relationships) intentionally mirrors what `supabase gen types` produces —
// the Supabase JS client's nested-select type inference (e.g. embedding
// menu_items under categories) silently collapses to `never` if any of
// this is missing, even though it isn't needed at runtime.

export type OrderStatus = 'placed' | 'preparing' | 'ready' | 'served';
export type AdminRole = 'manager' | 'kitchen' | 'captain';
export type DietaryType = 'veg' | 'non_veg' | 'egg' | 'seafood';
export type ServiceRequestType = 'call_waiter' | 'request_bill';
export type ServiceRequestStatus = 'pending' | 'acknowledged';
/** An add-on as charged on one order line (order_items.addons). */
export interface OrderLineAddon {
  label: string;
  price: number;
}
/** Which beverage menu a category belongs to; null = always shown (Food). */
export type BeverageMenu = 'all_day' | 'party';

export interface Database {
  public: {
    Tables: {
      tables: {
        Row: {
          id: string;
          table_number: string;
          section: string;
          sort_order: number;
          qr_code_url: string | null;
          is_active: boolean;
          created_at: string;
        };
        Insert: {
          id?: string;
          table_number: string;
          section?: string;
          sort_order?: number;
          qr_code_url?: string | null;
          is_active?: boolean;
          created_at?: string;
        };
        Update: Partial<Database['public']['Tables']['tables']['Insert']>;
        Relationships: [];
      };
      categories: {
        Row: {
          id: string;
          name: string;
          section: string;
          sort_order: number;
          image_url: string | null;
          beverage_menu: BeverageMenu | null;
          is_active: boolean;
          created_at: string;
        };
        Insert: {
          id?: string;
          name: string;
          section: string;
          sort_order?: number;
          image_url?: string | null;
          beverage_menu?: BeverageMenu | null;
          is_active?: boolean;
          created_at?: string;
        };
        Update: Partial<Database['public']['Tables']['categories']['Insert']>;
        Relationships: [];
      };
      menu_items: {
        Row: {
          id: string;
          category_id: string;
          name: string;
          description: string | null;
          price: number;
          image_url: string | null;
          dietary_type: DietaryType | null;
          is_alcoholic: boolean;
          is_available: boolean;
          sort_order: number;
          allergens: string[];
          created_at: string;
        };
        Insert: {
          id?: string;
          category_id: string;
          name: string;
          description?: string | null;
          price: number;
          image_url?: string | null;
          dietary_type?: DietaryType | null;
          is_alcoholic?: boolean;
          is_available?: boolean;
          sort_order?: number;
          allergens?: string[];
          created_at?: string;
        };
        Update: Partial<Database['public']['Tables']['menu_items']['Insert']>;
        Relationships: [
          {
            foreignKeyName: 'menu_items_category_id_fkey';
            columns: ['category_id'];
            isOneToOne: false;
            referencedRelation: 'categories';
            referencedColumns: ['id'];
          },
        ];
      };
      menu_item_variants: {
        Row: {
          id: string;
          menu_item_id: string;
          label: string;
          price: number;
          sort_order: number;
          is_active: boolean;
          created_at: string;
        };
        Insert: {
          id?: string;
          menu_item_id: string;
          label: string;
          price: number;
          is_active?: boolean;
          sort_order?: number;
          created_at?: string;
        };
        Update: Partial<Database['public']['Tables']['menu_item_variants']['Insert']>;
        Relationships: [
          {
            foreignKeyName: 'menu_item_variants_menu_item_id_fkey';
            columns: ['menu_item_id'];
            isOneToOne: false;
            referencedRelation: 'menu_items';
            referencedColumns: ['id'];
          },
        ];
      };
      orders: {
        Row: {
          id: string;
          table_id: string;
          status: OrderStatus;
          created_at: string;
          served_at: string | null;
          cancelled_at: string | null;
        };
        Insert: {
          id?: string;
          table_id: string;
          status?: OrderStatus;
          created_at?: string;
          served_at?: string | null;
          cancelled_at?: string | null;
        };
        Update: Partial<Database['public']['Tables']['orders']['Insert']>;
        Relationships: [
          {
            foreignKeyName: 'orders_table_id_fkey';
            columns: ['table_id'];
            isOneToOne: false;
            referencedRelation: 'tables';
            referencedColumns: ['id'];
          },
        ];
      };
      order_items: {
        Row: {
          id: string;
          order_id: string;
          menu_item_id: string;
          variant_id: string | null;
          quantity: number;
          notes: string | null;
          price_at_order: number;
          status: OrderStatus;
          addons: OrderLineAddon[];
          cancelled_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          order_id: string;
          menu_item_id: string;
          variant_id?: string | null;
          quantity: number;
          notes?: string | null;
          price_at_order: number;
          status?: OrderStatus;
          addons?: OrderLineAddon[];
          cancelled_at?: string | null;
          created_at?: string;
        };
        Update: Partial<Database['public']['Tables']['order_items']['Insert']>;
        Relationships: [
          {
            foreignKeyName: 'order_items_order_id_fkey';
            columns: ['order_id'];
            isOneToOne: false;
            referencedRelation: 'orders';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'order_items_menu_item_id_fkey';
            columns: ['menu_item_id'];
            isOneToOne: false;
            referencedRelation: 'menu_items';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'order_items_variant_id_fkey';
            columns: ['variant_id'];
            isOneToOne: false;
            referencedRelation: 'menu_item_variants';
            referencedColumns: ['id'];
          },
        ];
      };
      order_changes: {
        Row: OrderChangeRow;
        // Written only by correct_order().
        Insert: never;
        Update: never;
        Relationships: [
          {
            foreignKeyName: 'order_changes_order_id_fkey';
            columns: ['order_id'];
            isOneToOne: false;
            referencedRelation: 'orders';
            referencedColumns: ['id'];
          },
        ];
      };
      admin_users: {
        Row: {
          id: string;
          email: string;
          role: AdminRole;
          name: string | null;
          created_at: string;
        };
        Insert: {
          id: string;
          email: string;
          role?: AdminRole;
          name?: string | null;
          created_at?: string;
        };
        Update: Partial<Database['public']['Tables']['admin_users']['Insert']>;
        Relationships: [];
      };
      captain_tables: {
        Row: {
          table_id: string;
          captain_id: string;
          shift_date: string;
          assigned_at: string;
        };
        Insert: {
          table_id: string;
          captain_id: string;
          shift_date?: string;
          assigned_at?: string;
        };
        Update: Partial<Database['public']['Tables']['captain_tables']['Insert']>;
        Relationships: [];
      };
      cart_items: {
        Row: {
          id: string;
          table_id: string;
          guest_id: string;
          guest_name: string;
          menu_item_id: string;
          menu_item_name: string;
          category_name: string;
          variant_id: string | null;
          variant_label: string | null;
          unit_price: number;
          quantity: number;
          notes: string;
          image_url: string | null;
          addon_ids: string[];
          addon_labels: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          table_id: string;
          guest_id: string;
          guest_name?: string;
          menu_item_id: string;
          menu_item_name: string;
          category_name: string;
          variant_id?: string | null;
          variant_label?: string | null;
          unit_price: number;
          quantity: number;
          notes?: string;
          image_url?: string | null;
          addon_ids?: string[];
          addon_labels?: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Database['public']['Tables']['cart_items']['Insert']>;
        Relationships: [
          {
            foreignKeyName: 'cart_items_table_id_fkey';
            columns: ['table_id'];
            isOneToOne: false;
            referencedRelation: 'tables';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'cart_items_menu_item_id_fkey';
            columns: ['menu_item_id'];
            isOneToOne: false;
            referencedRelation: 'menu_items';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'cart_items_variant_id_fkey';
            columns: ['variant_id'];
            isOneToOne: false;
            referencedRelation: 'menu_item_variants';
            referencedColumns: ['id'];
          },
        ];
      };
      order_feedback: {
        Row: {
          id: string;
          order_id: string;
          rating: number;
          comment: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          order_id: string;
          rating: number;
          comment?: string | null;
          created_at?: string;
        };
        Update: Partial<Database['public']['Tables']['order_feedback']['Insert']>;
        Relationships: [
          {
            foreignKeyName: 'order_feedback_order_id_fkey';
            columns: ['order_id'];
            isOneToOne: true;
            referencedRelation: 'orders';
            referencedColumns: ['id'];
          },
        ];
      };
      service_requests: {
        Row: {
          id: string;
          table_id: string;
          type: ServiceRequestType;
          status: ServiceRequestStatus;
          created_at: string;
          acknowledged_at: string | null;
        };
        Insert: {
          id?: string;
          table_id: string;
          type: ServiceRequestType;
          status?: ServiceRequestStatus;
          created_at?: string;
          acknowledged_at?: string | null;
        };
        Update: Partial<Database['public']['Tables']['service_requests']['Insert']>;
        Relationships: [
          {
            foreignKeyName: 'service_requests_table_id_fkey';
            columns: ['table_id'];
            isOneToOne: false;
            referencedRelation: 'tables';
            referencedColumns: ['id'];
          },
        ];
      };
      staff_push_subscriptions: {
        Row: {
          id: string;
          user_id: string;
          endpoint: string;
          p256dh: string;
          auth: string;
          device_label: string | null;
          user_agent: string | null;
          last_seen_at: string;
          last_success_at: string | null;
          failure_count: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          endpoint: string;
          p256dh: string;
          auth: string;
          device_label?: string | null;
          user_agent?: string | null;
          last_seen_at?: string;
          last_success_at?: string | null;
          failure_count?: number;
          created_at?: string;
        };
        Update: Partial<Database['public']['Tables']['staff_push_subscriptions']['Insert']>;
        Relationships: [];
      };
      staff_notification_prefs: {
        Row: {
          user_id: string;
          new_orders: boolean;
          service_requests: boolean;
          order_ready: boolean;
          announcements: boolean;
          updated_at: string;
        };
        Insert: {
          user_id: string;
          new_orders?: boolean;
          service_requests?: boolean;
          order_ready?: boolean;
          announcements?: boolean;
          updated_at?: string;
        };
        Update: Partial<Database['public']['Tables']['staff_notification_prefs']['Insert']>;
        Relationships: [];
      };
      notification_jobs: {
        Row: NotificationJobRow;
        Insert: {
          id?: string;
          audience: 'staff' | 'guest';
          event: NotificationEvent;
          dedupe_key: string;
          title: string;
          body: string;
          url?: string;
          tag: string;
          table_id?: string | null;
          order_id?: string | null;
          target_user_id?: string | null;
          target_endpoint?: string | null;
          expires_at?: string;
          status?: NotificationJobStatus;
          attempts?: number;
          next_attempt_at?: string;
          locked_at?: string | null;
          delivered?: number;
          failed?: number;
          last_error?: string | null;
          created_at?: string;
          finished_at?: string | null;
        };
        Update: Partial<Database['public']['Tables']['notification_jobs']['Insert']>;
        Relationships: [];
      };
      notification_deliveries: {
        Row: {
          id: number;
          job_id: string;
          subscription_id: string | null;
          user_id: string | null;
          push_service: string | null;
          ok: boolean;
          status_code: number | null;
          error: string | null;
          created_at: string;
        };
        Insert: {
          job_id: string;
          subscription_id?: string | null;
          user_id?: string | null;
          push_service?: string | null;
          ok: boolean;
          status_code?: number | null;
          error?: string | null;
          created_at?: string;
        };
        Update: Partial<Database['public']['Tables']['notification_deliveries']['Insert']>;
        Relationships: [];
      };
      push_subscriptions: {
        Row: {
          id: string;
          order_id: string;
          endpoint: string;
          p256dh: string;
          auth: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          order_id: string;
          endpoint: string;
          p256dh: string;
          auth: string;
          created_at?: string;
        };
        Update: Partial<Database['public']['Tables']['push_subscriptions']['Insert']>;
        Relationships: [
          {
            foreignKeyName: 'push_subscriptions_order_id_fkey';
            columns: ['order_id'];
            isOneToOne: false;
            referencedRelation: 'orders';
            referencedColumns: ['id'];
          },
        ];
      };
      menu_addons: {
        Row: {
          id: string;
          category_id: string | null;
          menu_item_id: string | null;
          label: string;
          price: number;
          sort_order: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          category_id?: string | null;
          menu_item_id?: string | null;
          label: string;
          price: number;
          sort_order?: number;
          created_at?: string;
        };
        Update: Partial<Database['public']['Tables']['menu_addons']['Insert']>;
        Relationships: [];
      };
      app_settings: {
        Row: {
          id: boolean;
          party_menu_enabled: boolean;
          show_prices: boolean;
          updated_at: string;
        };
        Insert: {
          id?: boolean;
          party_menu_enabled?: boolean;
          show_prices?: boolean;
          updated_at?: string;
        };
        Update: Partial<Database['public']['Tables']['app_settings']['Insert']>;
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: {
      is_admin: {
        Args: Record<string, never>;
        Returns: boolean;
      };
      todays_captain_tables: {
        Args: Record<string, never>;
        Returns: { table_id: string; table_number: string; captain_id: string; captain_name: string }[];
      };
      place_order: {
        Args: { p_table_number: string; p_cart_item_ids: string[] };
        Returns: string;
      };
      correct_order: {
        Args: { p_order_id: string; p_items: { id: string; from: number; to: number }[]; p_reason: string };
        Returns: boolean;
      };
      table_running_total: {
        Args: { p_order_id: string };
        Returns: { total_amount: number; order_count: number }[];
      };
      save_item_sizes: {
        Args: { p_item_id: string; p_sizes: { id: string | null; label: string; price: number }[] };
        Returns: undefined;
      };
      is_manager: {
        Args: Record<string, never>;
        Returns: boolean;
      };
      register_staff_device: {
        Args: { p_endpoint: string; p_p256dh: string; p_auth: string; p_label?: string | null; p_user_agent?: string | null };
        Returns: string;
      };
      forget_push_device: {
        Args: { p_endpoint: string };
        Returns: undefined;
      };
      rotate_push_endpoint: {
        Args: { p_old_endpoint: string; p_new_endpoint: string; p_p256dh: string; p_auth: string };
        Returns: undefined;
      };
      claim_notification_jobs: {
        Args: { p_limit?: number; p_job_id?: string | null };
        Returns: NotificationJobRow[];
      };
      prune_notification_jobs: {
        Args: Record<string, never>;
        Returns: number;
      };
    };
    Enums: {
      order_status: OrderStatus;
      admin_role: AdminRole;
      dietary_type: DietaryType;
      service_request_type: ServiceRequestType;
      service_request_status: ServiceRequestStatus;
    };
    CompositeTypes: Record<string, never>;
  };
}

export type OrderChangeRow = {
  id: string;
  order_id: string;
  order_item_id: string | null;
  table_number: string;
  item_name: string;
  from_quantity: number;
  /** 0 = cancelled. */
  to_quantity: number;
  reason: string;
  changed_by: string | null;
  changed_by_name: string;
  created_at: string;
};

export type NotificationEvent = 'new_order' | 'order_corrected' | 'service_request' | 'order_ready' | 'announcement' | 'order_status' | 'test';
export type NotificationJobStatus = 'pending' | 'sending' | 'done' | 'failed';

export type NotificationJobRow = {
  id: string;
  audience: 'staff' | 'guest';
  event: NotificationEvent;
  dedupe_key: string;
  title: string;
  body: string;
  url: string;
  tag: string;
  table_id: string | null;
  order_id: string | null;
  target_user_id: string | null;
  target_endpoint: string | null;
  expires_at: string;
  status: NotificationJobStatus;
  attempts: number;
  next_attempt_at: string;
  locked_at: string | null;
  delivered: number;
  failed: number;
  last_error: string | null;
  created_at: string;
  finished_at: string | null;
};
