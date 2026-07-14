import type {
    ClientCommand,
    ClientGoodbye,
    ClientHello,
    ClientState,
    ClientTime,
    GroupUpdate,
    ServerCommand,
    ServerState,
    ServerTime,
    StreamClear,
    StreamEnd,
    StreamStart,
} from '@sendspin/sendspin-js';

export type ControllerCommandPayload = ClientCommand['payload']['controller'];

export type WireClientCommand = Wire<ClientCommand>;
export type WireClientGoodbye = Wire<ClientGoodbye>;
export type WireClientHello = Wire<ClientHello>;
export type WireClientMessage =
    | WireClientCommand
    | WireClientGoodbye
    | WireClientHello
    | WireClientState
    | WireClientTime;
export type WireClientState = Wire<ClientState>;

export type WireClientTime = Wire<ClientTime>;

export type WireGroupUpdate = Wire<GroupUpdate>;

export type WireServerCommand = Wire<ServerCommand>;
/** server/hello is untyped (`Record<string, unknown>`) in sendspin-js; the
 * field names below follow the protocol spec. */
export type WireServerHello = {
    payload: {
        active_roles: string[];
        connection_reason: 'discovery' | 'playback';
        name: string;
        server_id: string;
        version: number;
    };
    type: 'server/hello';
};
export type WireServerMessage =
    | WireGroupUpdate
    | WireServerCommand
    | WireServerHello
    | WireServerState
    | WireServerTime
    | WireStreamClear
    | WireStreamEnd
    | WireStreamStart;
export type WireServerState = Wire<ServerState>;
export type WireServerTime = Wire<ServerTime>;
export type WireStreamClear = Wire<StreamClear>;
export type WireStreamEnd = Wire<StreamEnd>;

export type WireStreamStart = Wire<StreamStart>;

/**
 * sendspin-js discriminates its message unions on a runtime `MessageType`
 * enum, which is only importable through the package's barrel (dragging the
 * whole player SDK into the bundle). These aliases keep the library's payload
 * shapes as the source of truth but rewrite the discriminant to its string
 * literal, so plain string comparisons typecheck without any runtime import.
 */
type Wire<T extends { payload: unknown; type: string }> = {
    payload: T['payload'];
    type: `${T['type']}`;
};
